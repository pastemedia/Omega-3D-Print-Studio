import unittest
from graphics_probe import classify


class RendererTests(unittest.TestCase):
    sample = dict(canvas="ANGLE (NVIDIA, RTX 3060)", browserRenderer="NVIDIA RTX 3060",
                  device="NVIDIA", vendorId=0x10DE, deviceId=1,
                  driver="1.2", webgl="enabled")

    def test_recognized_adapters(self):
        for vendor, name in [(0x10DE, "NVIDIA"), (0x8086, "Intel"), (0x1002, "Radeon")]:
            with self.subTest(name=name):
                info = dict(self.sample, vendorId=vendor, canvas=name,
                            browserRenderer=name, device=name)
                self.assertEqual(classify(info), "hardware-candidate")

    def test_ambiguous(self):
        for field, value in [("vendorId", 0), ("deviceId", 65535), ("canvas", ""),
                             ("webgl", "disabled"), ("browserRenderer", "Intel"),
                             ("driver", None)]:
            with self.subTest(field=field):
                self.assertEqual(classify({**self.sample, field: value}), "unverified")

    def test_software_overrides_enabled_status(self):
        for field in ["canvas", "browserRenderer", "device"]:
            for renderer in ["SwiftShader", "llvmpipe", "Microsoft Basic Render Driver",
                             "WARP", "VMware", "VirGL", "SwANGLE"]:
                with self.subTest(field=field, renderer=renderer):
                    info = {**self.sample, field: "NVIDIA " + renderer}
                    self.assertEqual(classify(info), "software-or-virtual")
