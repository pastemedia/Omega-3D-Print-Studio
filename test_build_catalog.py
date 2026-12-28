import unittest

from build_catalog import rectangle, resolve


class ProfileParser(unittest.TestCase):
    def test_origin_and_winding(self):
        self.assertEqual(rectangle("-100x-90,-100x90,100x90,100x-90"), [-100, -90, 200, 180])
        self.assertEqual(rectangle("3x3,228x3,228x228,3x228"), [3, 3, 225, 225])

    def test_invalid_beds(self):
        for shape in ("0x0,0x1,1x0", "0x0,1x1,0x1,1x0", "0x0,0x0,1x1,1x0",
                      "0x0,1x0,1x1,0x2", "0x0,infx0,infx1,0x1"):
            with self.subTest(shape=shape), self.assertRaises(ValueError):
                rectangle(shape)

    def test_inheritance(self):
        sections = {
            "printer:base": {"max_print_height": "130", "bed_shape": "shape"},
            "printer:tool": {"nozzle_diameter": "0.4"},
            "printer:child": {"inherits": "base; tool", "max_print_height": "150"},
        }
        data = resolve(sections, "child")
        self.assertEqual(data["max_print_height"], "150")
        self.assertEqual(data["bed_shape"], "shape")
        self.assertEqual(data["nozzle_diameter"], "0.4")
        self.assertEqual(sections["printer:base"]["max_print_height"], "130")
        sections["printer:base"]["inherits"] = "child"
        with self.assertRaises(ValueError):
            resolve(sections, "child")
        with self.assertRaises(KeyError):
            resolve(sections, "unknown")
