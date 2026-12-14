"""Unit tests for Si Cepu schema-safe open/closed hearing column detection."""
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import MagicMock

spec = importlib.util.spec_from_file_location('sicepu_sipp', Path(__file__).with_name('sicepu_sipp.py'))
sicepu_sipp = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sicepu_sipp)


class SiCepuSippColumnDetectionTest(unittest.TestCase):
    def test_detects_terbuka_and_keterangan(self):
        cursor = MagicMock()
        cursor.fetchall.return_value = [
            {'col_name': 'id'},
            {'col_name': 'terbuka'},
            {'col_name': 'keterangan'},
            {'col_name': 'agenda'},
        ]
        open_col, has_ket = sicepu_sipp._detect_hearing_open_column(cursor)
        self.assertEqual(open_col, 'terbuka')
        self.assertTrue(has_ket)

    def test_detects_sidang_terbuka_and_inverted_sidang_tertutup(self):
        cursor = MagicMock()
        cursor.fetchall.return_value = [{'col_name': 'sidang_terbuka'}]
        open_col, has_ket = sicepu_sipp._detect_hearing_open_column(cursor)
        self.assertEqual(open_col, 'sidang_terbuka')
        self.assertFalse(has_ket)

        cursor.fetchall.return_value = [{'col_name': 'sidang_tertutup'}]
        open_col2, _ = sicepu_sipp._detect_hearing_open_column(cursor)
        self.assertEqual(open_col2, 'sidang_tertutup')

    def test_handles_absent_visibility_columns_safely(self):
        cursor = MagicMock()
        cursor.fetchall.return_value = [{'col_name': 'id'}, {'col_name': 'tanggal_sidang'}]
        open_col, has_ket = sicepu_sipp._detect_hearing_open_column(cursor)
        self.assertIsNone(open_col)
        self.assertFalse(has_ket)

    def test_queries_do_not_order_by_nonexistent_pa_id(self):
        cursor = MagicMock()
        cursor.fetchall.return_value = []
        sicepu_sipp.read_sicepu_check(cursor, ['2026-12-14'])
        sicepu_sipp.read_sicepu_audit(cursor, '2026-12-14')
        executed_sql = ' '.join(call.args[0] for call in cursor.execute.call_args_list if call.args)
        self.assertNotIn('pa.id', executed_sql)


if __name__ == '__main__':
    unittest.main()
