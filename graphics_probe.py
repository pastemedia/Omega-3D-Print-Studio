"""Collect limited graphics evidence without storing browser command lines or paths."""
import re


def classify(info):
    renderers = (info["canvas"], info["browserRenderer"])
    if any(re.search(r"swiftshader|swangle|llvmpipe|softpipe|software|basic render|"
                     r"\bwarp\b|virtual|vmware|virgl|lavapipe|swrast|parallels",
                     name, re.I) for name in (*renderers, info["device"])):
        return "software-or-virtual"
    vendors = {0x10DE: r"nvidia", 0x8086: r"intel", 0x1002: r"amd|radeon"}
    vendor = vendors.get(info["vendorId"])
    if (vendor and info["deviceId"] not in (None, 0, 65535)
            and info["driver"] and info["webgl"] in ("enabled", "enabled_on")
            and all(re.search(vendor, name, re.I) for name in renderers)):
        return "hardware-candidate"
    return "unverified"


def probe(browser, canvas):
    name = canvas.evaluate("""element => {
        const gl = element.getContext("webgl2");
        if (!gl || gl.isContextLost()) throw Error("No live WebGL 2 viewport");
        const ext = gl.getExtension("WEBGL_debug_renderer_info");
        return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "";
    }""")
    session = browser.new_browser_cdp_session()
    try:
        gpu = session.send("SystemInfo.getInfo")["gpu"]
    finally:
        session.detach()
    device = (gpu.get("devices") or [{}])[0]
    info = dict(canvas=name or "", browser=browser.version,
                browserRenderer=gpu.get("auxAttributes", {}).get("glRenderer") or "",
                device=device.get("deviceString") or "",
                vendorId=device.get("vendorId"), deviceId=device.get("deviceId"),
                driver=device.get("driverVersion"),
                webgl=gpu.get("featureStatus", {}).get("webgl"))
    return dict(info, classification=classify(info))
