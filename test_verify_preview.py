"""Offline checks for preview comparisons. No executable is launched."""
import tempfile
import unittest
from pathlib import Path

from verify_preview import compare, inventory


class PreviewTest(unittest.TestCase):
    def test_identical(self):
        compare({'resources/app.asar': 'a'}, {'resources/app.asar': 'a'})

    def test_rename_preserves_bytes_but_fails_review(self):
        with self.assertRaisesRegex(ValueError, 'app.asar'):
            compare({'app.asar': 'a'}, {'other': 'a'})

    def test_swapped_content(self):
        with self.assertRaisesRegex(ValueError, 'a.dll'):
            compare({'a.dll': 'first', 'b.dll': 'second'},
                    {'b.dll': 'first', 'a.dll': 'second'})

    def test_extra(self):
        with self.assertRaisesRegex(ValueError, 'unexpected.dll'):
            compare({'app': 'a'}, {'app': 'a', 'unexpected.dll': 'b'})

    def test_empty(self):
        with self.assertRaisesRegex(ValueError, 'Empty'):
            compare({}, {})

    def test_nested_duplicate_contents(self):
        with tempfile.TemporaryDirectory() as root:
            base = Path(root)
            (base / 'resources').mkdir()
            for file in (base / 'test', base / 'resources' / 'test'):
                file.write_bytes(b'fixture')
            expected = inventory(base)
            self.assertEqual(set(expected), {'test', 'resources/test'})
            (base / 'test').unlink()
            with self.assertRaisesRegex(ValueError, 'test'):
                compare(expected, inventory(base))
