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

    def test_detect_table_columns_and_kasasi_banding_inzage_queries(self):
        col_map = {
            'perkara_banding': [
                'perkara_id', 'permohonan_banding', 'pengiriman_berkas_banding',
                'pemberitahuan_inzage', 'pemberitahuan_inzage_pembanding', 'pemberitahuan_inzage_terbanding',
                'pelaksanaan_inzage'
            ],
            'perkara_banding_detil': ['perkara_id', 'pemberitahuan_inzage', 'pelaksanaan_inzage'],
            'perkara_kasasi': [
                'perkara_id', 'permohonan_kasasi', 'pengiriman_berkas_kasasi',
                'pemberitahuan_inzage_kasasi', 'pelaksanaan_inzage_kasasi'
            ],
            'perkara_kasasi_detil': ['perkara_id', 'pemberitahuan_inzage_kasasi'],
            'perkara_pk': ['perkara_id', 'permohonan_pk', 'pemberitahuan_inzage_pk'],
            'perkara_pk_detil': [],
        }

        cursor = MagicMock()
        last_table = {'name': None}

        def fake_execute(sql, params=None):
            if 'information_schema.COLUMNS' in sql and params:
                last_table['name'] = params[0]
            else:
                last_table['name'] = None

        def fake_fetchall():
            tbl = last_table['name']
            if tbl and tbl in col_map:
                return [{'col_name': c} for c in col_map[tbl]]
            return []

        cursor.execute.side_effect = fake_execute
        cursor.fetchall.side_effect = fake_fetchall

        result = sicepu_sipp.read_sicepu_audit(cursor, '2026-12-15')
        self.assertIn('appeals_banding', result['groups'])
        self.assertIn('appeals_kasasi', result['groups'])
        self.assertIn('appeals_pk', result['groups'])

        executed_sql = '\n'.join(call.args[0] for call in cursor.execute.call_args_list if call.args)
        self.assertIn('pemberitahuan_inzage_kasasi', executed_sql)
        self.assertIn('perkara_kasasi_detil', executed_sql)
        self.assertIn('perkara_banding_detil', executed_sql)
        banding_inzage_sqls = [
            call.args[0]
            for call in cursor.execute.call_args_list
            if call.args and 'perkara_banding' in call.args[0] and 'pemberitahuan_inzage' in call.args[0]
        ]
        self.assertTrue(len(banding_inzage_sqls) >= 1)
        for q in banding_inzage_sqls:
            self.assertNotIn('h.tanggal_kirim IS NULL', q)

    def test_detects_full_month_relaas_appeal_memory_pk_id_and_civil_executions(self):
        col_map = {
            'perkara_putusan': ['putusan_verstek', 'pemberitahuan_putusan_pihak1'],
            'perkara_banding': ['penerimaan_memori_banding', 'penyerahan_memori_banding', 'panitera_pembuat_akta_banding', 'tanggal_cabut'],
            'perkara_banding_detil': ['pemberitahuan_inzage', 'penerimaan_memori_banding'],
            'perkara_kasasi': ['penerimaan_kontra_kasasi', 'penyerahan_kontra_kasasi', 'tidak_memenuhi_syarat'],
            'perkara_pk': ['penyerahan_memori_pk', 'pp_nama_pk'],
            'perkara_pk_detil': ['pk_id', 'pemberitahuan_inzage_pk'],
            'perkara_kasasi_penahanan': ['perkara_id', 'sampai', 'status_penahanan_id', 'penetapan_dokumen'],
            'delegasi_proses_masuk': ['document', 'tgl_pengiriman_relaas'],
            'perkara_eksekusi': ['id', 'perkara_id', 'permohonan_eksekusi', 'edoc_aanmaning', 'jurusita_nama', 'tanggal_cabut_eks'],
            'perkara_eksekusi_telaah': ['eksekusi_id'],
            'sys_audittrail': ['tablename', 'action', 'title', 'datetime'],
        }
        cursor = MagicMock()
        last_table = {'name': None}

        def fake_execute(sql, params=None):
            if 'information_schema.COLUMNS' in sql and params:
                last_table['name'] = params[0]
            else:
                last_table['name'] = None

        def fake_fetchall():
            tbl = last_table['name']
            if tbl and tbl in col_map:
                return [{'col_name': c} for c in col_map[tbl]]
            return []

        cursor.execute.side_effect = fake_execute
        cursor.fetchall.side_effect = fake_fetchall

        result = sicepu_sipp.read_sicepu_audit(cursor, '2026-12-17')
        self.assertIn('appeal_detentions', result['groups'])
        self.assertIn('civil_executions', result['groups'])

        executed_sql = '\n'.join(call.args[0] for call in cursor.execute.call_args_list if call.args)
        self.assertIn('penerimaan_memori_banding', executed_sql)
        self.assertIn('penerimaan_kontra_kasasi', executed_sql)
        self.assertIn('d.pk_id = h.id', executed_sql)
        self.assertIn('perkara_kasasi_penahanan', executed_sql)
        self.assertIn('perkara_eksekusi', executed_sql)
        self.assertIn('civil_party_count', executed_sql)

        first_hearing_call = [
            call.args for call in cursor.execute.call_args_list
            if call.args and 'first_hearing' not in call.args[0] and 'j.urutan = 1' in call.args[0]
        ]
        self.assertEqual(first_hearing_call[0][1], ('2026-12-01', '2027-01-01'))


if __name__ == '__main__':
    unittest.main()
