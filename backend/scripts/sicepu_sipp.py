"""Fixed read-only SIPP queries for Si Cepu daily hearing checks, comprehensive EIS audit, and staff sync."""

from datetime import date, timedelta


_ACTIVE_MEDIATION_EXISTS = """
    EXISTS(
        SELECT 1 FROM perkara_mediasi m
        WHERE m.perkara_id = {alias}.perkara_id
          AND m.dimulai_mediasi > '1000-01-01'
          AND (m.keputusan_mediasi IS NULL OR m.keputusan_mediasi <= '1000-01-01')
          AND (m.tgl_laporan_mediator IS NULL OR m.tgl_laporan_mediator <= '1000-01-01')
    )
"""

_WITNESS_INCOMPLETE_COUNT = """
    (
        SELECT COUNT(*)
        FROM perkara_pihak5 w
        WHERE w.perkara_id = {alias}.perkara_id
          AND (
              TRIM(COALESCE(w.nama, '')) = ''
              OR TRIM(COALESCE(w.jenis_saksi, '')) IN ('', '0')
              OR COALESCE(w.urutan, 0) <= 0
              OR COALESCE(w.saksi_pihak_ke, 0) <= 0
              OR COALESCE(w.jenis_pihak_id, 0) <= 0
              OR NOT EXISTS(SELECT 1 FROM pihak px WHERE px.id = w.pihak_id)
              OR TRIM(COALESCE(w.alamat, '')) = ''
          )
    )
"""


_HEARING_OPEN_COLUMN_CANDIDATES = (
    "terbuka",
    "sidang_terbuka",
    "terbuka_untuk_umum",
    "terbuka_umum",
    "sifat_sidang",
    "is_terbuka",
    "status_sidang_terbuka",
    "sidang_tertutup",
)


def _detect_table_columns(cursor, table_name):
    cursor.execute(
        """
        SELECT COLUMN_NAME AS col_name
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = %s
        """,
        (table_name,),
    )
    cols = set()
    for row in cursor.fetchall() or []:
        if isinstance(row, dict):
            val = row.get("col_name") or row.get("COLUMN_NAME") or row.get("column_name")
        elif isinstance(row, (list, tuple)) and row:
            val = row[0]
        else:
            val = None
        if val:
            cols.add(str(val).strip().lower())
    return cols


def _detect_hearing_open_column(cursor):
    cols = _detect_table_columns(cursor, "perkara_jadwal_sidang")
    open_col = next((col for col in _HEARING_OPEN_COLUMN_CANDIDATES if col in cols), None)
    return open_col, ("keterangan" in cols)


def _valid_dates(dates):
    cleaned = []
    for raw in dates or []:
        if not isinstance(raw, str) or len(raw) != 10:
            raise ValueError("Invalid ISO date for Si Cepu check")
        parsed = date.fromisoformat(raw).isoformat()
        if parsed not in cleaned:
            cleaned.append(parsed)
    if not cleaned or len(cleaned) > 7:
        raise ValueError("Si Cepu check requires 1 to 7 dates")
    return cleaned


def _group_staff(rows, fields):
    grouped = {}
    for row in rows:
        key = row["perkara_id"]
        bucket = grouped.setdefault(key, [])
        entry = {field: row.get(field) for field in fields}
        bucket.append(entry)
    return grouped


def _fetch_staff_by_perkara(cursor, perkara_ids):
    if not perkara_ids:
        return {}
    id_placeholders = ", ".join(["%s"] * len(perkara_ids))
    id_params = tuple(perkara_ids)

    cursor.execute(
        f"""
        SELECT perkara_id, panitera_id, NULLIF(TRIM(COALESCE(panitera_nip, '')), '') AS panitera_nip,
               TRIM(COALESCE(panitera_nama, '')) AS panitera_nama, urutan
        FROM perkara_panitera_pn
        WHERE perkara_id IN ({id_placeholders})
          AND aktif = 'Y'
          AND TRIM(COALESCE(panitera_nama, '')) <> ''
        ORDER BY perkara_id ASC, urutan ASC, id ASC
        """,
        id_params,
    )
    panitera_map = _group_staff(cursor.fetchall(), ("panitera_id", "panitera_nip", "panitera_nama", "urutan"))

    cursor.execute(
        f"""
        SELECT perkara_id, jurusita_id, NULLIF(TRIM(COALESCE(jurusita_nip, '')), '') AS jurusita_nip,
               TRIM(COALESCE(jurusita_nama, '')) AS jurusita_nama, urutan
        FROM perkara_jurusita
        WHERE perkara_id IN ({id_placeholders})
          AND aktif = 'Y'
          AND TRIM(COALESCE(jurusita_nama, '')) <> ''
        ORDER BY perkara_id ASC, urutan ASC, id ASC
        """,
        id_params,
    )
    jurusita_map = _group_staff(cursor.fetchall(), ("jurusita_id", "jurusita_nip", "jurusita_nama", "urutan"))

    cursor.execute(
        f"""
        SELECT perkara_id, hakim_id, NULLIF(TRIM(COALESCE(hakim_nip, '')), '') AS hakim_nip,
               TRIM(COALESCE(hakim_nama, '')) AS hakim_nama,
               NULLIF(TRIM(COALESCE(jabatan_hakim_nama, '')), '') AS jabatan_hakim_nama,
               urutan
        FROM perkara_hakim_pn
        WHERE perkara_id IN ({id_placeholders})
          AND aktif = 'Y'
          AND TRIM(COALESCE(hakim_nama, '')) <> ''
        ORDER BY perkara_id ASC, urutan ASC, id ASC
        """,
        id_params,
    )
    hakim_map = _group_staff(
        cursor.fetchall(),
        ("hakim_id", "hakim_nip", "hakim_nama", "jabatan_hakim_nama", "urutan"),
    )

    return {
        pid: {
            "panitera": panitera_map.get(pid, []),
            "jurusita": jurusita_map.get(pid, []),
            "hakim": hakim_map.get(pid, []),
        }
        for pid in perkara_ids
    }


def read_sicepu_check(cursor, dates, nomor_perkara=None):
    """Fetch hearings for target dates (optionally filtered to one case) along with EIS entry state and active staff."""
    target_dates = _valid_dates(dates)
    open_col, has_keterangan = _detect_hearing_open_column(cursor)
    visibility_select = (
        f"j.{open_col} AS sidang_terbuka_raw, '{open_col}' AS sidang_terbuka_col,"
        if open_col
        else "NULL AS sidang_terbuka_raw, NULL AS sidang_terbuka_col,"
    )
    keterangan_select = (
        "NULLIF(TRIM(COALESCE(j.keterangan, '')), '') AS keterangan_sidang,"
        if has_keterangan
        else "NULL AS keterangan_sidang,"
    )
    placeholders = ", ".join(["%s"] * len(target_dates))
    where_extra = ""
    params = list(target_dates)
    if nomor_perkara is not None:
        clean_nomor = str(nomor_perkara).strip()
        if not clean_nomor or len(clean_nomor) > 120:
            raise ValueError("Invalid case number for Si Cepu single-case check")
        where_extra = " AND p.nomor_perkara = %s"
        params.append(clean_nomor)
    cursor.execute(
        f"""
        SELECT
            j.id AS sidang_id,
            j.perkara_id,
            p.nomor_perkara,
            p.jenis_perkara_nama,
            p.alur_perkara_id,
            p.pihak_dipublikasikan,
            NULLIF(TRIM(COALESCE(p.pihak1_text, '')), '') AS pihak1_text,
            NULLIF(TRIM(COALESCE(p.pihak2_text, '')), '') AS pihak2_text,
            j.urutan,
            j.tanggal_sidang,
            j.jam_sidang,
            j.sampai_jam,
            j.agenda,
            j.ruangan,
            j.ditunda,
            j.alasan_ditunda,
            {visibility_select}
            {keterangan_select}
            NULLIF(TRIM(COALESCE(j.edoc_bas, '')), '') AS edoc_bas,
            EXISTS(
                SELECT 1
                FROM perkara_jadwal_sidang j2
                WHERE j2.perkara_id = j.perkara_id
                  AND (j2.urutan > j.urutan OR (j2.tanggal_sidang > j.tanggal_sidang AND j2.id <> j.id))
            ) AS has_next_hearing,
            (
                SELECT MIN(j2.tanggal_sidang)
                FROM perkara_jadwal_sidang j2
                WHERE j2.perkara_id = j.perkara_id
                  AND (j2.urutan > j.urutan OR (j2.tanggal_sidang > j.tanggal_sidang AND j2.id <> j.id))
            ) AS next_hearing_date,
            (
                EXISTS(
                    SELECT 1
                    FROM template_perkara_bas b
                    WHERE b.perkara_id = j.perkara_id
                      AND b.sidang_id = j.id
                      AND TRIM(COALESCE(b.isian, '')) <> ''
                )
                OR EXISTS(
                    SELECT 1
                    FROM perkara_jadwal_sidang_detil d
                    WHERE d.perkara_id = j.perkara_id
                      AND d.sidang_id = j.id
                      AND TRIM(COALESCE(d.uraian, '')) <> ''
                )
            ) AS has_bas_template,
            (
                SELECT COUNT(*)
                FROM perkara_pihak5 w
                WHERE w.perkara_id = j.perkara_id
                  AND TRIM(COALESCE(w.nama, '')) <> ''
            ) AS witness_named_count,
            {_WITNESS_INCOMPLETE_COUNT.format(alias='j')} AS witness_incomplete_count,
            {_ACTIVE_MEDIATION_EXISTS.format(alias='j')} AS has_active_mediation,
            (
                SELECT COUNT(*)
                FROM perkara_keterangan_saksi k
                WHERE k.perkara_id = j.perkara_id
                  AND TRIM(COALESCE(k.pertanyaan, '')) <> ''
                  AND TRIM(COALESCE(k.jawaban, '')) <> ''
            ) AS witness_qa_complete_count,
            (
                SELECT MAX(pt.tanggal_penuntutan)
                FROM perkara_penuntutan pt
                WHERE pt.perkara_id = j.perkara_id
                  AND pt.tanggal_penuntutan > '1000-01-01'
            ) AS tuntutan_tanggal,
            (
                SELECT NULLIF(TRIM(COALESCE(pt.isi_penuntutan_dok, '')), '')
                FROM perkara_penuntutan pt
                WHERE pt.perkara_id = j.perkara_id
                  AND TRIM(COALESCE(pt.isi_penuntutan_dok, '')) NOT IN ('', '0', '-')
                ORDER BY pt.tanggal_penuntutan DESC
                LIMIT 1
            ) AS tuntutan_dok,
            (
                SELECT CASE WHEN pu.tanggal_putusan > '1000-01-01' THEN pu.tanggal_putusan ELSE NULL END
                FROM perkara_putusan pu
                WHERE pu.perkara_id = j.perkara_id
                ORDER BY pu.tanggal_putusan DESC
                LIMIT 1
            ) AS putusan_tanggal,
            (
                SELECT NULLIF(TRIM(COALESCE(pu.amar_putusan_dok, '')), '')
                FROM perkara_putusan pu
                WHERE pu.perkara_id = j.perkara_id
                  AND TRIM(COALESCE(pu.amar_putusan_dok, '')) NOT IN ('', '0', '-')
                ORDER BY pu.tanggal_putusan DESC
                LIMIT 1
            ) AS putusan_amar_dok,
            (
                SELECT NULLIF(TRIM(COALESCE(pu.amar_putusan_anonimisasi_dok, '')), '')
                FROM perkara_putusan pu
                WHERE pu.perkara_id = j.perkara_id
                  AND TRIM(COALESCE(pu.amar_putusan_anonimisasi_dok, '')) NOT IN ('', '0', '-')
                ORDER BY pu.tanggal_putusan DESC
                LIMIT 1
            ) AS putusan_anonim_dok,
            (
                SELECT CASE WHEN pu.tanggal_minutasi > '1000-01-01' THEN pu.tanggal_minutasi ELSE NULL END
                FROM perkara_putusan pu
                WHERE pu.perkara_id = j.perkara_id
                ORDER BY pu.tanggal_putusan DESC
                LIMIT 1
            ) AS putusan_minutasi,
            (
                SELECT NULLIF(LEFT(TRIM(COALESCE(pu.amar_putusan, '')), 4000), '')
                FROM perkara_putusan pu
                WHERE pu.perkara_id = j.perkara_id
                ORDER BY pu.tanggal_putusan DESC
                LIMIT 1
            ) AS putusan_amar_text,
            EXISTS(
                SELECT 1
                FROM perkara_putusan_anonim pa
                WHERE pa.perkara_id = j.perkara_id
                  AND TRIM(COALESCE(pa.amar_anonim, '')) <> ''
            ) AS putusan_anonim_text_present,
            (
                SELECT NULLIF(LEFT(TRIM(COALESCE(pa.amar_anonim, '')), 4000), '')
                FROM perkara_putusan_anonim pa
                WHERE pa.perkara_id = j.perkara_id
                  AND TRIM(COALESCE(pa.amar_anonim, '')) <> ''
                LIMIT 1
            ) AS putusan_anonim_text,
            (
                SELECT COUNT(*)
                FROM perkara_pelaksanaan_relaas r
                WHERE r.perkara_id = j.perkara_id
                  AND r.sidang_id = j.id
            ) AS relaas_total,
            (
                SELECT COUNT(*)
                FROM perkara_pelaksanaan_relaas r
                WHERE r.perkara_id = j.perkara_id
                  AND r.sidang_id = j.id
                  AND TRIM(COALESCE(r.doc_relaas, '')) IN ('', '0', '-')
            ) AS relaas_missing_doc,
            EXISTS(
                SELECT 1
                FROM perkara_court_calendar cc
                WHERE cc.perkara_id = j.perkara_id
            ) AS has_court_calendar_plan,
            (
                SELECT NULLIF(TRIM(COALESCE(ec.edoc_calender, '')), '')
                FROM perkara_edoc_calendar ec
                WHERE ec.perkara_id = j.perkara_id
                  AND TRIM(COALESCE(ec.edoc_calender, '')) NOT IN ('', '0', '-')
                ORDER BY ec.id DESC
                LIMIT 1
            ) AS court_calendar_doc,
            (
                (SELECT COUNT(*) FROM perkara_pihak1 pp1 WHERE pp1.perkara_id = j.perkara_id)
                + (SELECT COUNT(*) FROM perkara_pihak2 pp2 WHERE pp2.perkara_id = j.perkara_id)
                + (SELECT COUNT(*) FROM perkara_pihak4 pp4 WHERE pp4.perkara_id = j.perkara_id)
            ) AS civil_party_count
        FROM perkara_jadwal_sidang j
        JOIN perkara p ON p.perkara_id = j.perkara_id
        WHERE j.tanggal_sidang IN ({placeholders}){where_extra}
        ORDER BY j.tanggal_sidang ASC, j.jam_sidang ASC, j.id ASC
        """,
        tuple(params),
    )
    hearings = cursor.fetchall()
    if not hearings:
        return {"dates": target_dates, "hearings": []}

    perkara_ids = sorted({int(row["perkara_id"]) for row in hearings if row.get("perkara_id") is not None})
    staff_map = _fetch_staff_by_perkara(cursor, perkara_ids)

    for row in hearings:
        pid = int(row["perkara_id"])
        row["staff"] = staff_map.get(pid, {"panitera": [], "jurusita": [], "hakim": []})

    return {"dates": target_dates, "hearings": hearings}


def read_sicepu_case(cursor, nomor_perkara, target_date):
    """Fast single-case hearing + EIS entry state query for instant bot verification."""
    return read_sicepu_check(cursor, [target_date], nomor_perkara=nomor_perkara)


def read_sicepu_audit(cursor, today_iso):
    """Fetch comprehensive EIS audit candidates across active and current-month cases."""
    today_date = date.fromisoformat(str(today_iso))
    today_str = today_date.isoformat()
    month_start = today_date.replace(day=1).isoformat()
    next_month_start = (today_date.replace(day=28) + timedelta(days=4)).replace(day=1).isoformat()
    next_day = (today_date + timedelta(days=1)).isoformat()
    cutoff_45 = (today_date - timedelta(days=45)).isoformat()
    cutoff_60 = (today_date - timedelta(days=60)).isoformat()
    cutoff_90 = (today_date - timedelta(days=90)).isoformat()
    cutoff_180 = (today_date - timedelta(days=180)).isoformat()
    cutoff_730 = (today_date - timedelta(days=730)).isoformat()
    audittrail_cols = _detect_table_columns(cursor, "sys_audittrail")
    mh_bas_audit_select = (
        "(SELECT MIN(a.datetime) FROM sys_audittrail a "
        "WHERE a.tablename = 'perkara_jadwal_sidang' "
        "AND a.action IN ('UNGGAH', 'UPDATE', 'INSERT') "
        "AND a.title LIKE CONCAT('%%[id=', j.id, ']')) AS bas_audit_at"
        if {"tablename", "action", "title", "datetime"}.issubset(audittrail_cols)
        else "NULL AS bas_audit_at"
    )
    open_col, has_keterangan = _detect_hearing_open_column(cursor)
    mh_visibility_select = (
        f"j.{open_col} AS sidang_terbuka_raw, '{open_col}' AS sidang_terbuka_col,"
        if open_col
        else "NULL AS sidang_terbuka_raw, NULL AS sidang_terbuka_col,"
    )
    mh_keterangan_select = (
        "NULLIF(TRIM(COALESCE(j.keterangan, '')), '') AS keterangan_sidang,"
        if has_keterangan
        else "NULL AS keterangan_sidang,"
    )
    pd_last_visibility_select = (
        f"(SELECT j.{open_col} FROM perkara_jadwal_sidang j WHERE j.perkara_id = p.perkara_id ORDER BY j.tanggal_sidang DESC, j.id DESC LIMIT 1) AS last_hearing_terbuka_raw, '{open_col}' AS sidang_terbuka_col,"
        if open_col
        else "NULL AS last_hearing_terbuka_raw, NULL AS sidang_terbuka_col,"
    )
    pd_last_keterangan_select = (
        "(SELECT NULLIF(TRIM(COALESCE(j.keterangan, '')), '') FROM perkara_jadwal_sidang j WHERE j.perkara_id = p.perkara_id ORDER BY j.tanggal_sidang DESC, j.id DESC LIMIT 1) AS last_hearing_keterangan,"
        if has_keterangan
        else "NULL AS last_hearing_keterangan,"
    )

    groups = {}

    # 1. Registration cases (current month)
    cursor.execute(
        """
        SELECT p.perkara_id, p.nomor_perkara, p.tanggal_pendaftaran,
               p.jenis_perkara_nama, p.alur_perkara_id, p.pihak_dipublikasikan,
               NULLIF(TRIM(COALESCE(p.dakwaan_dok, '')), '') AS dakwaan_dok,
               NULLIF(TRIM(COALESCE(p.petitum_dok, '')), '') AS petitum_dok,
               p.nilai_sengketa,
               (
                   EXISTS(SELECT 1 FROM perkara_barang_bukti bb WHERE bb.perkara_id = p.perkara_id AND NULLIF(TRIM(bb.jenis_barang_bukti), '') IS NOT NULL)
                   OR EXISTS(SELECT 1 FROM perkara_barang_bukti_perdata bbp WHERE bbp.perkara_id = p.perkara_id AND NULLIF(TRIM(bbp.jenis_barang_bukti), '') IS NOT NULL)
               ) AS has_barang_bukti
        FROM perkara p
        WHERE p.tanggal_pendaftaran >= %s
        ORDER BY p.tanggal_pendaftaran DESC, p.perkara_id DESC
        """,
        (month_start,),
    )
    groups["registration_cases"] = cursor.fetchall()

    # 2. Early appointments on undecided recent cases
    cursor.execute(
        """
        SELECT p.perkara_id, p.nomor_perkara, p.tanggal_pendaftaran, p.alur_perkara_id,
               (
                   SELECT MIN(h.tanggal_penetapan)
                   FROM perkara_hakim_pn h
                   WHERE h.perkara_id = p.perkara_id AND h.tahapan_id = 10
                     AND h.hakim_id > 0 AND h.tanggal_penetapan > '1000-01-01'
               ) AS first_judge_date,
               EXISTS(
                   SELECT 1 FROM perkara_hakim_pn h
                   WHERE h.perkara_id = p.perkara_id AND h.tahapan_id = 10 AND h.hakim_id > 0 AND h.aktif = 'Y'
               ) AS has_active_judge,
               EXISTS(
                   SELECT 1 FROM perkara_panitera_pn pp
                   WHERE pp.perkara_id = p.perkara_id AND pp.tahapan_id = 10 AND pp.panitera_id > 0 AND pp.aktif = 'Y'
               ) AS has_active_pp,
               EXISTS(
                   SELECT 1 FROM perkara_jurusita js
                   WHERE js.perkara_id = p.perkara_id AND js.tahapan_id = 10 AND js.jurusita_id > 0 AND js.aktif = 'Y'
               ) AS has_active_js,
               EXISTS(
                   SELECT 1 FROM perkara_penetapan_hari_sidang phs
                   WHERE phs.perkara_id = p.perkara_id AND phs.tahapan_id = 12 AND phs.jadwalsidang_id > 0
               ) AS has_phs
        FROM perkara p
        WHERE p.tanggal_pendaftaran >= %s
          AND NOT EXISTS(
              SELECT 1 FROM perkara_putusan pu
              WHERE pu.perkara_id = p.perkara_id AND pu.tanggal_putusan > '1000-01-01'
          )
        ORDER BY p.tanggal_pendaftaran DESC, p.perkara_id DESC
        """,
        (cutoff_45,),
    )
    groups["early_appointments"] = cursor.fetchall()

    # 3. Overdue hearings (undecided cases whose latest hearing date is already past)
    cursor.execute(
        f"""
        SELECT p.perkara_id, p.nomor_perkara, p.jenis_perkara_nama, p.alur_perkara_id,
               j.tanggal_sidang AS last_hearing_date,
               j.agenda AS last_agenda,
               j.urutan AS last_urutan,
               j.ruangan AS last_ruangan,
               j.ditunda AS last_ditunda,
               j.alasan_ditunda AS last_alasan_ditunda,
               {_ACTIVE_MEDIATION_EXISTS.format(alias='j')} AS has_active_mediation
        FROM perkara p
        JOIN perkara_jadwal_sidang j ON j.perkara_id = p.perkara_id
        WHERE NOT EXISTS(
                SELECT 1 FROM perkara_putusan pu
                WHERE pu.perkara_id = p.perkara_id AND pu.tanggal_putusan > '1000-01-01'
              )
          AND j.id = (
              SELECT j2.id
              FROM perkara_jadwal_sidang j2
              WHERE j2.perkara_id = p.perkara_id
              ORDER BY j2.tanggal_sidang DESC, j2.id DESC
              LIMIT 1
          )
          AND j.tanggal_sidang < %s
          AND j.tanggal_sidang >= %s
        ORDER BY j.tanggal_sidang DESC, p.perkara_id DESC
        """,
        (today_str, cutoff_180),
    )
    groups["overdue_hearings"] = cursor.fetchall()

    # 4. Monthly hearings (for accumulated BAS, Witness, Charge, and Open/Closed hearing checks)
    cursor.execute(
        f"""
        SELECT j.id AS sidang_id, j.perkara_id, p.nomor_perkara,
               p.alur_perkara_id, p.jenis_perkara_nama, p.pihak_dipublikasikan,
               NULLIF(TRIM(COALESCE(p.pihak1_text, '')), '') AS pihak1_text,
               NULLIF(TRIM(COALESCE(p.pihak2_text, '')), '') AS pihak2_text,
               j.tanggal_sidang, j.jam_sidang, j.agenda, j.urutan,
               j.ditunda, j.alasan_ditunda,
               {mh_visibility_select}
               {mh_keterangan_select}
               NULLIF(TRIM(COALESCE(j.edoc_bas, '')), '') AS edoc_bas,
               EXISTS(
                   SELECT 1 FROM perkara_jadwal_sidang j2
                   WHERE j2.perkara_id = j.perkara_id
                     AND (j2.urutan > j.urutan OR (j2.tanggal_sidang > j.tanggal_sidang AND j2.id <> j.id))
               ) AS has_next_hearing,
               (
                   SELECT CASE WHEN pu.tanggal_putusan > '1000-01-01' THEN pu.tanggal_putusan ELSE NULL END
                   FROM perkara_putusan pu
                   WHERE pu.perkara_id = j.perkara_id
                   ORDER BY pu.tanggal_putusan DESC
                   LIMIT 1
               ) AS putusan_tanggal,
               (
                   SELECT COUNT(*) FROM perkara_pihak5 w
                   WHERE w.perkara_id = j.perkara_id AND TRIM(COALESCE(w.nama, '')) <> ''
               ) AS witness_named_count,
               {_WITNESS_INCOMPLETE_COUNT.format(alias='j')} AS witness_incomplete_count,
               (
                   SELECT COUNT(*) FROM perkara_keterangan_saksi k
                   WHERE k.perkara_id = j.perkara_id
                     AND TRIM(COALESCE(k.pertanyaan, '')) <> ''
                     AND TRIM(COALESCE(k.jawaban, '')) <> ''
               ) AS witness_qa_complete_count,
               (
                   SELECT MAX(pt.tanggal_penuntutan)
                   FROM perkara_penuntutan pt
                   WHERE pt.perkara_id = j.perkara_id
                     AND pt.tanggal_penuntutan > '1000-01-01'
               ) AS tuntutan_tanggal,
               (
                   SELECT NULLIF(TRIM(COALESCE(pt.isi_penuntutan_dok, '')), '')
                   FROM perkara_penuntutan pt
                   WHERE pt.perkara_id = j.perkara_id
                     AND TRIM(COALESCE(pt.isi_penuntutan_dok, '')) NOT IN ('', '0', '-')
                   ORDER BY pt.tanggal_penuntutan DESC
                   LIMIT 1
               ) AS tuntutan_dok,
               {mh_bas_audit_select}
        FROM perkara_jadwal_sidang j
        JOIN perkara p ON p.perkara_id = j.perkara_id
        WHERE j.tanggal_sidang >= %s AND j.tanggal_sidang <= %s
        ORDER BY j.tanggal_sidang DESC, j.id DESC
        """,
        (month_start, today_str),
    )
    groups["monthly_hearings"] = cursor.fetchall()

    # 5. Active detentions on undecided criminal cases
    cursor.execute(
        """
        SELECT p.perkara_id, p.nomor_perkara,
               MAX(CASE WHEN t.sampai > '1000-01-01' THEN t.sampai ELSE NULL END) AS max_sampai,
               SUM(CASE WHEN t.sampai IS NULL OR t.sampai <= '1000-01-01' THEN 1 ELSE 0 END) AS missing_sampai_count
        FROM penahanan_terdakwa t
        JOIN perkara p ON p.perkara_id = t.perkara_id
        WHERE t.jenis_penahanan_id IN (7, 8)
          AND t.status_penahanan_id = 1
          AND NOT EXISTS(
              SELECT 1 FROM perkara_putusan pu
              WHERE pu.perkara_id = p.perkara_id AND pu.tanggal_putusan > '1000-01-01'
          )
        GROUP BY p.perkara_id, p.nomor_perkara
        ORDER BY max_sampai ASC, p.perkara_id DESC
        """
    )
    groups["active_detentions"] = cursor.fetchall()

    # 6. Mediation & Diversi missing report dates (civil mediation & active/recent diversi)
    cursor.execute(
        """
        SELECT 'mediasi' AS kind, p.perkara_id, p.nomor_perkara,
               CASE WHEN m.dimulai_mediasi > '1000-01-01' THEN m.dimulai_mediasi ELSE NULL END AS started_at,
               CASE WHEN m.keputusan_mediasi > '1000-01-01' THEN m.keputusan_mediasi ELSE NULL END AS decided_at
        FROM perkara_mediasi m
        JOIN perkara p ON p.perkara_id = m.perkara_id
        WHERE p.nomor_perkara REGEXP '/Pdt[.]|/Pdt/'
          AND (m.tgl_laporan_mediator IS NULL OR m.tgl_laporan_mediator <= '1000-01-01')
          AND (
              NOT EXISTS(
                  SELECT 1 FROM perkara_putusan pu
                  WHERE pu.perkara_id = p.perkara_id AND pu.tanggal_putusan > '1000-01-01'
              )
              OR COALESCE(NULLIF(m.keputusan_mediasi, '0000-00-00'), NULLIF(m.dimulai_mediasi, '0000-00-00')) >= %s
          )
        UNION ALL
        SELECT 'diversi' AS kind, p.perkara_id, p.nomor_perkara,
               CASE WHEN d.tgl_musyawarah > '1000-01-01' THEN d.tgl_musyawarah
                    WHEN d.tgl_penetapan_musyawarah > '1000-01-01' THEN d.tgl_penetapan_musyawarah
                    ELSE NULL END AS started_at,
               CASE WHEN d.tgl_kesepakatan_diversi > '1000-01-01' THEN d.tgl_kesepakatan_diversi ELSE NULL END AS decided_at
        FROM perkara_diversi d
        JOIN perkara p ON p.perkara_id = d.perkara_id
        WHERE (d.tgl_laporan_hakim IS NULL OR d.tgl_laporan_hakim <= '1000-01-01')
          AND (
              NOT EXISTS(
                  SELECT 1 FROM perkara_putusan pu
                  WHERE pu.perkara_id = p.perkara_id AND pu.tanggal_putusan > '1000-01-01'
              )
              OR COALESCE(NULLIF(d.tgl_kesepakatan_diversi, '0000-00-00'), NULLIF(d.tgl_musyawarah, '0000-00-00'), NULLIF(d.tgl_penetapan_musyawarah, '0000-00-00')) >= %s
          )
        """,
        (cutoff_60, cutoff_90),
    )
    groups["mediation_diversi"] = cursor.fetchall()

    # 7. Post-decision checks (last 60 days)
    putusan_cols = _detect_table_columns(cursor, "perkara_putusan")
    pd_verstek_select = (
        "NULLIF(TRIM(COALESCE(pu.putusan_verstek, '')), '') AS putusan_verstek,"
        if "putusan_verstek" in putusan_cols
        else "NULL AS putusan_verstek,"
    )
    pd_pbt_cols = []
    for pbt_col in (
        "pemberitahuan_putusan",
        "pemberitahuan_putusan_pihak1",
        "pemberitahuan_putusan_pihak2",
        "pemberitahuan_putusan_pihak3",
        "tanggal_cabut",
        "tanggal_gugur",
    ):
        if pbt_col in putusan_cols:
            pd_pbt_cols.append(f"CASE WHEN pu.{pbt_col} > '1000-01-01' THEN pu.{pbt_col} ELSE NULL END AS {pbt_col},")
        else:
            pd_pbt_cols.append(f"NULL AS {pbt_col},")

    cursor.execute(
        f"""
        SELECT p.perkara_id, p.nomor_perkara, p.jenis_perkara_nama, p.alur_perkara_id, p.pihak_dipublikasikan,
               NULLIF(TRIM(COALESCE(p.pihak1_text, '')), '') AS pihak1_text,
               NULLIF(TRIM(COALESCE(p.pihak2_text, '')), '') AS pihak2_text,
               pu.tanggal_putusan,
               {pd_verstek_select}
               {' '.join(pd_pbt_cols)}
               CASE WHEN pu.tanggal_minutasi > '1000-01-01' THEN pu.tanggal_minutasi ELSE NULL END AS tanggal_minutasi,
               CASE WHEN pu.tanggal_bht > '1000-01-01' THEN pu.tanggal_bht ELSE NULL END AS tanggal_bht,
               NULLIF(TRIM(COALESCE(pu.amar_putusan_dok, '')), '') AS amar_putusan_dok,
               NULLIF(TRIM(COALESCE(pu.amar_putusan_anonimisasi_dok, '')), '') AS amar_putusan_anonimisasi_dok,
               NULLIF(LEFT(TRIM(COALESCE(pu.amar_putusan, '')), 4000), '') AS amar_putusan_text,
               EXISTS(
                   SELECT 1 FROM perkara_putusan_anonim pa
                   WHERE pa.perkara_id = p.perkara_id AND TRIM(COALESCE(pa.amar_anonim, '')) <> ''
               ) AS anonim_text_present,
               (
                   SELECT NULLIF(LEFT(TRIM(COALESCE(pa.amar_anonim, '')), 4000), '')
                   FROM perkara_putusan_anonim pa
                   WHERE pa.perkara_id = p.perkara_id AND TRIM(COALESCE(pa.amar_anonim, '')) <> ''
                   LIMIT 1
               ) AS amar_anonim_text,
               (
                   SELECT MAX(j.tanggal_sidang)
                   FROM perkara_jadwal_sidang j
                   WHERE j.perkara_id = p.perkara_id
               ) AS last_hearing_date,
               (
                   SELECT j.agenda
                   FROM perkara_jadwal_sidang j
                   WHERE j.perkara_id = p.perkara_id
                   ORDER BY j.tanggal_sidang DESC, j.id DESC
                   LIMIT 1
               ) AS last_hearing_agenda,
               {pd_last_visibility_select}
               {pd_last_keterangan_select}
               EXISTS(SELECT 1 FROM perkara_banding b WHERE b.perkara_id = p.perkara_id) AS has_banding,
               EXISTS(SELECT 1 FROM perkara_kasasi k WHERE k.perkara_id = p.perkara_id) AS has_kasasi,
               (
                   SELECT MAX(x.tanggal)
                   FROM perkara_proses x
                   WHERE x.perkara_id = p.perkara_id
                     AND x.proses_id = 218
                     AND x.tanggal > '1000-01-01'
               ) AS pemberitahuan_putusan_date,
               EXISTS(SELECT 1 FROM arsip a WHERE a.perkara_id = p.perkara_id) AS has_arsip,
               (
                   SELECT MAX(CASE WHEN a.tanggal_masuk_arsip > '1000-01-01' THEN a.tanggal_masuk_arsip ELSE NULL END)
                   FROM arsip a WHERE a.perkara_id = p.perkara_id
               ) AS tanggal_masuk_arsip,
               (SELECT COUNT(*) FROM perkara_biaya pb WHERE pb.perkara_id = p.perkara_id) AS biaya_rows,
               (SELECT COALESCE(SUM(pb.sisa), 0) FROM perkara_biaya pb WHERE pb.perkara_id = p.perkara_id) AS sisa_biaya,
               EXISTS(
                   SELECT 1 FROM penahanan_terdakwa t2
                   WHERE t2.perkara_id = p.perkara_id
                     AND t2.jenis_penahanan_id IN (7, 8)
                     AND t2.status_penahanan_id = 1
               ) AS has_pn_detention,
               (
                   SELECT SUM(CASE WHEN t.sampai IS NULL OR t.sampai <= '1000-01-01' THEN 1 ELSE 0 END)
                   FROM penahanan_terdakwa t WHERE t.perkara_id = p.perkara_id
               ) AS detention_missing_sampai,
               (
                   SELECT MAX(CASE WHEN t.sampai > '1000-01-01' THEN t.sampai ELSE NULL END)
                   FROM penahanan_terdakwa t WHERE t.perkara_id = p.perkara_id
               ) AS detention_max_sampai
        FROM perkara_putusan pu
        JOIN perkara p ON p.perkara_id = pu.perkara_id
        WHERE pu.tanggal_putusan >= %s AND pu.tanggal_putusan <= %s
        ORDER BY pu.tanggal_putusan DESC, p.perkara_id DESC
        """,
        (cutoff_60, today_str),
    )
    groups["post_decision"] = cursor.fetchall()

    # 8. Banding deadlines (last 180 days, not yet sent)
    banding_cols = _detect_table_columns(cursor, "perkara_banding")
    banding_detil_cols = _detect_table_columns(cursor, "perkara_banding_detil")
    banding_extra_cols = []
    for col in (
        "pemberitahuan_inzage_pembanding",
        "pemberitahuan_inzage_terbanding",
        "pelaksanaan_inzage",
        "pelaksanaan_inzage_pembanding",
        "pelaksanaan_inzage_terbanding",
        "tanggal_cabut",
        "tanggal_gugur",
    ):
        if col in banding_cols:
            banding_extra_cols.append(f"CASE WHEN h.{col} > '1000-01-01' THEN h.{col} ELSE NULL END AS {col},")
        else:
            banding_extra_cols.append(f"NULL AS {col},")
    for mem_col in (
        "penerimaan_memori_banding",
        "penyerahan_memori_banding",
        "penerimaan_kontra_banding",
        "penyerahan_kontra_banding",
    ):
        main_expr = f"CASE WHEN h.{mem_col} > '1000-01-01' THEN h.{mem_col} ELSE NULL END" if mem_col in banding_cols else "NULL"
        if mem_col in banding_detil_cols:
            det_expr = f"(SELECT MAX(CASE WHEN d.{mem_col} > '1000-01-01' THEN d.{mem_col} ELSE NULL END) FROM perkara_banding_detil d WHERE d.perkara_id = h.perkara_id)"
            banding_extra_cols.append(f"COALESCE({main_expr}, {det_expr}) AS {mem_col},")
        else:
            banding_extra_cols.append(f"{main_expr} AS {mem_col},")
    if "panitera_pembuat_akta_banding" in banding_cols:
        banding_extra_cols.append("NULLIF(TRIM(COALESCE(h.panitera_pembuat_akta_banding, '')), '') AS panitera_pembuat_akta_banding,")
    else:
        banding_extra_cols.append("NULL AS panitera_pembuat_akta_banding,")
    if "pemberitahuan_inzage" in banding_detil_cols:
        banding_extra_cols.append(
            "(SELECT MAX(CASE WHEN d.pemberitahuan_inzage > '1000-01-01' THEN d.pemberitahuan_inzage ELSE NULL END) FROM perkara_banding_detil d WHERE d.perkara_id = h.perkara_id) AS detil_inzage_date,"
        )
        banding_extra_cols.append(
            "(SELECT SUM(CASE WHEN d.pemberitahuan_inzage IS NULL OR d.pemberitahuan_inzage <= '1000-01-01' THEN 1 ELSE 0 END) FROM perkara_banding_detil d WHERE d.perkara_id = h.perkara_id) AS detil_missing_inzage_count,"
        )
    else:
        banding_extra_cols.append("NULL AS detil_inzage_date, 0 AS detil_missing_inzage_count,")
    if "pelaksanaan_inzage" in banding_detil_cols:
        banding_extra_cols.append(
            "(SELECT MAX(CASE WHEN d.pelaksanaan_inzage > '1000-01-01' THEN d.pelaksanaan_inzage ELSE NULL END) FROM perkara_banding_detil d WHERE d.perkara_id = h.perkara_id) AS detil_pelaksanaan_date,"
        )
    else:
        banding_extra_cols.append("NULL AS detil_pelaksanaan_date,")

    cursor.execute(
        f"""
        SELECT p.perkara_id, p.nomor_perkara, a.kode AS alur_kode,
               h.permohonan_banding,
               CASE WHEN h.pemberitahuan_permohonan_banding > '1000-01-01' THEN h.pemberitahuan_permohonan_banding ELSE NULL END AS pemberitahuan_permohonan_banding,
               (
                   SELECT MIN(x.tanggal) FROM perkara_proses x
                   WHERE x.perkara_id = h.perkara_id AND x.proses_id = 301 AND x.tanggal > '1000-01-01'
               ) AS proses_301_date,
               CASE WHEN h.pemberitahuan_inzage > '1000-01-01' THEN h.pemberitahuan_inzage ELSE NULL END AS pemberitahuan_inzage,
               {' '.join(banding_extra_cols)}
               CASE WHEN h.pengiriman_berkas_banding > '1000-01-01' THEN h.pengiriman_berkas_banding ELSE NULL END AS pengiriman_berkas_banding,
               CASE WHEN h.tanggal_kirim > '1000-01-01' THEN DATE(h.tanggal_kirim) ELSE NULL END AS tanggal_kirim
        FROM perkara_banding h
        JOIN perkara p ON p.perkara_id = h.perkara_id
        LEFT JOIN alur_perkara a ON a.id = p.alur_perkara_id
        WHERE h.permohonan_banding >= %s
          AND (h.pengiriman_berkas_banding IS NULL OR h.pengiriman_berkas_banding <= '1000-01-01')
        ORDER BY h.permohonan_banding ASC, p.perkara_id DESC
        """,
        (cutoff_180,),
    )
    groups["appeals_banding"] = cursor.fetchall()

    # 9. Kasasi deadlines (last 180 days, not yet sent)
    kasasi_cols = _detect_table_columns(cursor, "perkara_kasasi")
    kasasi_detil_cols = _detect_table_columns(cursor, "perkara_kasasi_detil")
    kasasi_extra_cols = []
    for col in (
        "pemberitahuan_inzage_kasasi",
        "pemberitahuan_inzage_pemohon_kasasi",
        "pemberitahuan_inzage_termohon_kasasi",
        "pelaksanaan_inzage_kasasi",
        "pelaksanaan_inzage_pemohon_kasasi",
        "pelaksanaan_inzage_termohon_kasasi",
        "penerimaan_kontra_kasasi",
        "penyerahan_kontra_kasasi",
        "tanggal_cabut",
        "tanggal_kirim",
    ):
        if col in kasasi_cols:
            kasasi_extra_cols.append(f"CASE WHEN h.{col} > '1000-01-01' THEN DATE(h.{col}) ELSE NULL END AS {col},")
        else:
            kasasi_extra_cols.append(f"NULL AS {col},")
    if "tidak_memenuhi_syarat" in kasasi_cols:
        kasasi_extra_cols.append("NULLIF(TRIM(COALESCE(h.tidak_memenuhi_syarat, '')), '') AS tidak_memenuhi_syarat,")
    else:
        kasasi_extra_cols.append("NULL AS tidak_memenuhi_syarat,")
    if "pemberitahuan_inzage_kasasi" in kasasi_detil_cols:
        kasasi_extra_cols.append(
            "(SELECT MAX(CASE WHEN d.pemberitahuan_inzage_kasasi > '1000-01-01' THEN d.pemberitahuan_inzage_kasasi ELSE NULL END) FROM perkara_kasasi_detil d WHERE d.perkara_id = h.perkara_id) AS detil_inzage_date,"
        )
        kasasi_extra_cols.append(
            "(SELECT SUM(CASE WHEN d.pemberitahuan_inzage_kasasi IS NULL OR d.pemberitahuan_inzage_kasasi <= '1000-01-01' THEN 1 ELSE 0 END) FROM perkara_kasasi_detil d WHERE d.perkara_id = h.perkara_id) AS detil_missing_inzage_count,"
        )
    else:
        kasasi_extra_cols.append("NULL AS detil_inzage_date, 0 AS detil_missing_inzage_count,")
    if "pelaksanaan_inzage_kasasi" in kasasi_detil_cols:
        kasasi_extra_cols.append(
            "(SELECT MAX(CASE WHEN d.pelaksanaan_inzage_kasasi > '1000-01-01' THEN d.pelaksanaan_inzage_kasasi ELSE NULL END) FROM perkara_kasasi_detil d WHERE d.perkara_id = h.perkara_id) AS detil_pelaksanaan_date,"
        )
    else:
        kasasi_extra_cols.append("NULL AS detil_pelaksanaan_date,")

    cursor.execute(
        f"""
        SELECT p.perkara_id, p.nomor_perkara, a.kode AS alur_kode,
               h.permohonan_kasasi,
               CASE WHEN h.pemberitahuan_kasasi > '1000-01-01' THEN h.pemberitahuan_kasasi ELSE NULL END AS pemberitahuan_kasasi,
               {' '.join(kasasi_extra_cols)}
               CASE WHEN h.penerimaan_memori_kasasi > '1000-01-01' THEN h.penerimaan_memori_kasasi ELSE NULL END AS penerimaan_memori_kasasi,
               CASE WHEN h.penyerahan_memori_kasasi > '1000-01-01' THEN h.penyerahan_memori_kasasi ELSE NULL END AS penyerahan_memori_kasasi,
               CASE WHEN h.pengiriman_berkas_kasasi > '1000-01-01' THEN h.pengiriman_berkas_kasasi ELSE NULL END AS pengiriman_berkas_kasasi
        FROM perkara_kasasi h
        JOIN perkara p ON p.perkara_id = h.perkara_id
        LEFT JOIN alur_perkara a ON a.id = p.alur_perkara_id
        WHERE h.permohonan_kasasi >= %s
          AND (h.pengiriman_berkas_kasasi IS NULL OR h.pengiriman_berkas_kasasi <= '1000-01-01')
        ORDER BY h.permohonan_kasasi ASC, p.perkara_id DESC
        """,
        (cutoff_180,),
    )
    groups["appeals_kasasi"] = cursor.fetchall()

    # 9b. PK (Peninjauan Kembali) deadlines (last 180 days, not yet sent)
    pk_cols = _detect_table_columns(cursor, "perkara_pk")
    pk_detil_cols = _detect_table_columns(cursor, "perkara_pk_detil")
    pk_detil_scope = " AND (d.pk_id = h.id OR d.pk_id IS NULL OR d.pk_id = 0)" if "pk_id" in pk_detil_cols else ""
    pk_extra_cols = []
    for col in (
        "pemberitahuan_inzage_pk",
        "pemberitahuan_inzage_pemohon_pk",
        "pemberitahuan_inzage_termohon_pk",
        "pelaksanaan_inzage_pk",
        "pelaksanaan_inzage_pemohon_pk",
        "pelaksanaan_inzage_termohon_pk",
        "penyerahan_memori_pk",
        "penyerahan_kontra_pk",
        "tanggal_cabut",
        "tanggal_kirim",
    ):
        if col in pk_cols:
            pk_extra_cols.append(f"CASE WHEN h.{col} > '1000-01-01' THEN DATE(h.{col}) ELSE NULL END AS {col},")
        else:
            pk_extra_cols.append(f"NULL AS {col},")
    if "tidak_memenuhi_syarat" in pk_cols:
        pk_extra_cols.append("NULLIF(TRIM(COALESCE(h.tidak_memenuhi_syarat, '')), '') AS tidak_memenuhi_syarat,")
    else:
        pk_extra_cols.append("NULL AS tidak_memenuhi_syarat,")
    if "pp_nama_pk" in pk_cols:
        pk_extra_cols.append("NULLIF(TRIM(COALESCE(h.pp_nama_pk, '')), '') AS pp_nama_pk,")
    else:
        pk_extra_cols.append("NULL AS pp_nama_pk,")
    if "pemberitahuan_inzage_pk" in pk_detil_cols:
        pk_extra_cols.append(
            f"(SELECT MAX(CASE WHEN d.pemberitahuan_inzage_pk > '1000-01-01' THEN d.pemberitahuan_inzage_pk ELSE NULL END) FROM perkara_pk_detil d WHERE d.perkara_id = h.perkara_id{pk_detil_scope}) AS detil_inzage_date,"
        )
        pk_extra_cols.append(
            f"(SELECT SUM(CASE WHEN d.pemberitahuan_inzage_pk IS NULL OR d.pemberitahuan_inzage_pk <= '1000-01-01' THEN 1 ELSE 0 END) FROM perkara_pk_detil d WHERE d.perkara_id = h.perkara_id{pk_detil_scope}) AS detil_missing_inzage_count,"
        )
    else:
        pk_extra_cols.append("NULL AS detil_inzage_date, 0 AS detil_missing_inzage_count,")
    if "pelaksanaan_inzage_pk" in pk_detil_cols:
        pk_extra_cols.append(
            f"(SELECT MAX(CASE WHEN d.pelaksanaan_inzage_pk > '1000-01-01' THEN d.pelaksanaan_inzage_pk ELSE NULL END) FROM perkara_pk_detil d WHERE d.perkara_id = h.perkara_id{pk_detil_scope}) AS detil_pelaksanaan_date,"
        )
    else:
        pk_extra_cols.append("NULL AS detil_pelaksanaan_date,")

    cursor.execute(
        f"""
        SELECT p.perkara_id, p.nomor_perkara, a.kode AS alur_kode,
               h.id AS pk_id,
               h.permohonan_pk,
               CASE WHEN h.pemberitahuan_pk > '1000-01-01' THEN h.pemberitahuan_pk ELSE NULL END AS pemberitahuan_pk,
               {' '.join(pk_extra_cols)}
               CASE WHEN h.penerimaan_memori_pk > '1000-01-01' THEN h.penerimaan_memori_pk ELSE NULL END AS penerimaan_memori_pk,
               CASE WHEN h.penerimaan_kontra_pk > '1000-01-01' THEN h.penerimaan_kontra_pk ELSE NULL END AS penerimaan_kontra_pk,
               CASE WHEN h.pemeriksaan_pk > '1000-01-01' THEN h.pemeriksaan_pk ELSE NULL END AS pemeriksaan_pk,
               CASE WHEN h.pengiriman_berkas_pk > '1000-01-01' THEN h.pengiriman_berkas_pk ELSE NULL END AS pengiriman_berkas_pk
        FROM perkara_pk h
        JOIN perkara p ON p.perkara_id = h.perkara_id
        LEFT JOIN alur_perkara a ON a.id = p.alur_perkara_id
        WHERE h.permohonan_pk >= %s
          AND (h.pengiriman_berkas_pk IS NULL OR h.pengiriman_berkas_pk <= '1000-01-01')
        ORDER BY h.permohonan_pk ASC, p.perkara_id DESC, h.id DESC
        """,
        (cutoff_180,),
    )
    groups["appeals_pk"] = cursor.fetchall()

    # 9c. Active detentions during appeal / kasasi (perkara_kasasi_penahanan)
    kasasi_penahanan_cols = _detect_table_columns(cursor, "perkara_kasasi_penahanan")
    if {"perkara_id", "sampai"}.issubset(kasasi_penahanan_cols):
        kp_status_where = "AND kp.status_penahanan_id = 1" if "status_penahanan_id" in kasasi_penahanan_cols else ""
        if {"penetapan_dokumen", "dokumen"}.issubset(kasasi_penahanan_cols):
            kp_doc_expr = "COALESCE(NULLIF(TRIM(COALESCE(kp.penetapan_dokumen, '')), ''), NULLIF(TRIM(COALESCE(kp.dokumen, '')), ''), '')"
        elif "penetapan_dokumen" in kasasi_penahanan_cols:
            kp_doc_expr = "TRIM(COALESCE(kp.penetapan_dokumen, ''))"
        elif "dokumen" in kasasi_penahanan_cols:
            kp_doc_expr = "TRIM(COALESCE(kp.dokumen, ''))"
        else:
            kp_doc_expr = "'ok'"
        cursor.execute(
            f"""
            SELECT p.perkara_id, p.nomor_perkara,
                   MAX(CASE WHEN kp.sampai > '1000-01-01' THEN kp.sampai ELSE NULL END) AS max_sampai,
                   SUM(CASE WHEN kp.sampai IS NULL OR kp.sampai <= '1000-01-01' THEN 1 ELSE 0 END) AS missing_sampai_count,
                   SUM(CASE WHEN {kp_doc_expr} IN ('', '0', '-') THEN 1 ELSE 0 END) AS missing_doc_count
            FROM perkara_kasasi_penahanan kp
            JOIN perkara p ON p.perkara_id = kp.perkara_id
            LEFT JOIN perkara_kasasi k ON k.perkara_id = kp.perkara_id
            WHERE (k.putusan_kasasi IS NULL OR k.putusan_kasasi <= '1000-01-01')
              {kp_status_where}
            GROUP BY p.perkara_id, p.nomor_perkara
            ORDER BY max_sampai ASC, p.perkara_id DESC
            """
        )
        groups["appeal_detentions"] = cursor.fetchall()
    else:
        groups["appeal_detentions"] = []

    # 10. Incoming delegations pending relaas or missing doc/dispatch (last 60 days)
    del_cols = _detect_table_columns(cursor, "delegasi_proses_masuk")
    del_doc_select = (
        "NULLIF(TRIM(COALESCE(x.document, '')), '') AS relaas_doc,"
        if "document" in del_cols
        else "NULL AS relaas_doc,"
    )
    del_ship_select = (
        "CASE WHEN x.tgl_pengiriman_relaas > '1000-01-01' THEN x.tgl_pengiriman_relaas ELSE NULL END AS tgl_pengiriman_relaas,"
        if "tgl_pengiriman_relaas" in del_cols
        else "NULL AS tgl_pengiriman_relaas,"
    )
    del_pending_conds = ["(x.tgl_relaas IS NULL OR x.tgl_relaas <= '1000-01-01')"]
    if "document" in del_cols:
        del_pending_conds.append("TRIM(COALESCE(x.document, '')) IN ('', '0', '-')")
    if "tgl_pengiriman_relaas" in del_cols:
        del_pending_conds.append("(x.tgl_pengiriman_relaas IS NULL OR x.tgl_pengiriman_relaas <= '1000-01-01')")

    cursor.execute(
        f"""
        SELECT x.delegasi_id,
               COALESCE(p.perkara_id, dm.perkara_id) AS perkara_id,
               COALESCE(p.nomor_perkara, dm.nomor_perkara) AS nomor_perkara,
               dm.pn_asal_text,
               x.tgl_surat_diterima,
               CASE WHEN x.tgl_relaas > '1000-01-01' THEN x.tgl_relaas ELSE NULL END AS tgl_relaas,
               {del_doc_select}
               {del_ship_select}
               x.jurusita_id,
               NULLIF(TRIM(COALESCE(x.jurusita_nama, '')), '') AS jurusita_nama
        FROM delegasi_proses_masuk x
        JOIN delegasi_masuk dm ON dm.id = x.delegasi_id
        LEFT JOIN perkara p ON p.perkara_id = dm.perkara_id
        WHERE x.tgl_surat_diterima >= %s
          AND ({' OR '.join(del_pending_conds)})
        ORDER BY x.tgl_surat_diterima ASC, x.delegasi_id DESC
        """,
        (cutoff_60,),
    )
    groups["delegations"] = cursor.fetchall()

    # 11. Active undecided cases approaching 5-month performance threshold (>= 115 days old)
    cursor.execute(
        """
        SELECT p.perkara_id, p.nomor_perkara, p.tanggal_pendaftaran,
               CASE WHEN p.nomor_perkara REGEXP '/Pdt[.]|/Pdt/'
                    THEN COALESCE(
                        (SELECT MIN(j.tanggal_sidang) FROM perkara_jadwal_sidang j
                         WHERE j.perkara_id = p.perkara_id
                           AND j.tanggal_sidang >= COALESCE(
                               (SELECT MAX(m.keputusan_mediasi) FROM perkara_mediasi m
                                WHERE m.perkara_id = p.perkara_id AND m.keputusan_mediasi > '1000-01-01'),
                               '1000-01-01')),
                        (SELECT MIN(j.tanggal_sidang) FROM perkara_jadwal_sidang j
                         WHERE j.perkara_id = p.perkara_id)
                    )
                    ELSE p.tanggal_pendaftaran END AS start_date
        FROM perkara p
        WHERE p.tanggal_pendaftaran >= %s
          AND DATEDIFF(%s, p.tanggal_pendaftaran) >= 115
          AND NOT EXISTS(
              SELECT 1 FROM perkara_putusan pu
              WHERE pu.perkara_id = p.perkara_id AND pu.tanggal_putusan > '1000-01-01'
          )
        ORDER BY p.tanggal_pendaftaran ASC, p.perkara_id ASC
        """,
        (cutoff_730, today_str),
    )
    groups["active_aging"] = cursor.fetchall()

    # 12. Current-month prosecutorial charges (tuntutan)
    cursor.execute(
        """
        SELECT p.perkara_id, p.nomor_perkara, p.alur_perkara_id,
               pt.tanggal_penuntutan,
               NULLIF(TRIM(COALESCE(pt.isi_penuntutan_dok, '')), '') AS tuntutan_dok,
               CASE WHEN pt.diinput_tanggal > '1000-01-01' THEN pt.diinput_tanggal ELSE NULL END AS diinput_tanggal
        FROM perkara_penuntutan pt
        JOIN perkara p ON p.perkara_id = pt.perkara_id
        WHERE pt.tanggal_penuntutan >= %s AND pt.tanggal_penuntutan < %s
        ORDER BY pt.tanggal_penuntutan DESC, p.perkara_id DESC
        """,
        (month_start, next_day),
    )
    groups["monthly_charges"] = cursor.fetchall()

    # 13. Current-month first-hearing docs (Relaas I & Court Calendar, full month window)
    cursor.execute(
        """
        SELECT j.id AS sidang_id, j.perkara_id, p.nomor_perkara, p.alur_perkara_id,
               p.jenis_perkara_nama,
               j.tanggal_sidang, j.jam_sidang,
               (
                   SELECT COUNT(*)
                   FROM perkara_pelaksanaan_relaas r
                   WHERE r.perkara_id = j.perkara_id AND r.sidang_id = j.id
               ) AS relaas_total,
               (
                   SELECT COUNT(*)
                   FROM perkara_pelaksanaan_relaas r
                   WHERE r.perkara_id = j.perkara_id
                     AND r.sidang_id = j.id
                     AND TRIM(COALESCE(r.doc_relaas, '')) IN ('', '0', '-')
               ) AS relaas_missing_doc,
               EXISTS(
                   SELECT 1 FROM perkara_court_calendar cc
                   WHERE cc.perkara_id = j.perkara_id
               ) AS has_court_calendar_plan,
               (
                   SELECT NULLIF(TRIM(COALESCE(ec.edoc_calender, '')), '')
                   FROM perkara_edoc_calendar ec
                   WHERE ec.perkara_id = j.perkara_id
                     AND TRIM(COALESCE(ec.edoc_calender, '')) NOT IN ('', '0', '-')
                   ORDER BY ec.id DESC
                   LIMIT 1
               ) AS court_calendar_doc,
               (
                   (SELECT COUNT(*) FROM perkara_pihak1 pp1 WHERE pp1.perkara_id = j.perkara_id)
                   + (SELECT COUNT(*) FROM perkara_pihak2 pp2 WHERE pp2.perkara_id = j.perkara_id)
                   + (SELECT COUNT(*) FROM perkara_pihak4 pp4 WHERE pp4.perkara_id = j.perkara_id)
               ) AS civil_party_count
        FROM perkara_jadwal_sidang j
        JOIN perkara p ON p.perkara_id = j.perkara_id
        WHERE j.urutan = 1
          AND j.tanggal_sidang >= %s AND j.tanggal_sidang < %s
        ORDER BY j.tanggal_sidang DESC, j.id DESC
        """,
        (month_start, next_month_start),
    )
    groups["first_hearing_docs_month"] = cursor.fetchall()

    # 13b. Active civil executions & aanmaning monitoring (last 180 days)
    eks_cols = _detect_table_columns(cursor, "perkara_eksekusi")
    telaah_cols = _detect_table_columns(cursor, "perkara_eksekusi_telaah")
    if {"id", "perkara_id", "permohonan_eksekusi"}.issubset(eks_cols):
        eks_nomor_expr = (
            "COALESCE(NULLIF(TRIM(COALESCE(e.eksekusi_nomor_perkara, '')), ''), p.nomor_perkara, NULLIF(TRIM(COALESCE(e.nomor_perkara_pn, '')), ''))"
            if {"eksekusi_nomor_perkara", "nomor_perkara_pn"}.issubset(eks_cols)
            else "p.nomor_perkara"
        )
        eks_pen_teg_sel = (
            "CASE WHEN e.penetapan_teguran_eksekusi > '1000-01-01' THEN e.penetapan_teguran_eksekusi ELSE NULL END AS penetapan_teguran_eksekusi,"
            if "penetapan_teguran_eksekusi" in eks_cols
            else "NULL AS penetapan_teguran_eksekusi,"
        )
        eks_edoc_sel = (
            "NULLIF(TRIM(COALESCE(e.edoc_aanmaning, '')), '') AS edoc_aanmaning,"
            if "edoc_aanmaning" in eks_cols
            else "NULL AS edoc_aanmaning,"
        )
        eks_pel_teg_sel = (
            "CASE WHEN e.pelaksanaan_teguran_eksekusi > '1000-01-01' THEN e.pelaksanaan_teguran_eksekusi ELSE NULL END AS pelaksanaan_teguran_eksekusi,"
            if "pelaksanaan_teguran_eksekusi" in eks_cols
            else "NULL AS pelaksanaan_teguran_eksekusi,"
        )
        eks_js_id_sel = "e.jurusita_id," if "jurusita_id" in eks_cols else "NULL AS jurusita_id,"
        eks_js_nama_sel = (
            "NULLIF(TRIM(COALESCE(e.jurusita_nama, '')), '') AS jurusita_nama,"
            if "jurusita_nama" in eks_cols
            else "NULL AS jurusita_nama,"
        )
        eks_telaah_sel = (
            "EXISTS(SELECT 1 FROM perkara_eksekusi_telaah t WHERE t.eksekusi_id = e.id) AS has_telaah"
            if {"eksekusi_id"}.issubset(telaah_cols)
            else "NULL AS has_telaah"
        )
        eks_done_conds = []
        for done_col in ("tanggal_cabut_eks", "pelaksanaan_eksekusi_rill", "pelaksanaan_eksekusi_lelang", "penetapan_noneksekusi"):
            if done_col in eks_cols:
                eks_done_conds.append(f"AND (e.{done_col} IS NULL OR e.{done_col} <= '1000-01-01')")
        cursor.execute(
            f"""
            SELECT e.id AS eksekusi_id,
                   e.perkara_id,
                   {eks_nomor_expr} AS nomor_perkara,
                   e.permohonan_eksekusi,
                   {eks_pen_teg_sel}
                   {eks_edoc_sel}
                   {eks_pel_teg_sel}
                   {eks_js_id_sel}
                   {eks_js_nama_sel}
                   {eks_telaah_sel}
            FROM perkara_eksekusi e
            LEFT JOIN perkara p ON p.perkara_id = e.perkara_id
            WHERE e.permohonan_eksekusi >= %s
              {' '.join(eks_done_conds)}
            ORDER BY e.permohonan_eksekusi ASC, e.id DESC
            """,
            (cutoff_180,),
        )
        groups["civil_executions"] = cursor.fetchall()
    else:
        groups["civil_executions"] = []

    # 14. Current-month 1x24h input compliance checks (score accuracy)
    compliance_24h = {}

    cursor.execute(
        """
        SELECT p.perkara_id, p.nomor_perkara, j.id AS sidang_id, j.urutan, j.tanggal_sidang,
               (
                   SELECT MAX(j0.tanggal_sidang)
                   FROM perkara_jadwal_sidang j0
                   WHERE j0.perkara_id = j.perkara_id AND j0.id < j.id
               ) AS event_at,
               MIN(a.datetime) AS comparison_at
        FROM sys_audittrail a
        JOIN perkara_jadwal_sidang j
          ON j.id = CAST(SUBSTRING_INDEX(SUBSTRING_INDEX(a.title, '[id=', -1), ']', 1) AS UNSIGNED)
        JOIN perkara p ON p.perkara_id = j.perkara_id
        WHERE a.tablename = 'perkara_jadwal_sidang'
          AND a.formname = 'PENUNDAAN JADWAL SIDANG'
          AND a.action = 'INSERT'
          AND a.title REGEXP '[[]id=[0-9]+[]]$'
          AND j.urutan > 1
          AND j.tanggal_sidang >= %s AND j.tanggal_sidang < %s
          AND YEAR((
              SELECT MAX(j0.tanggal_sidang)
              FROM perkara_jadwal_sidang j0
              WHERE j0.perkara_id = j.perkara_id AND j0.id < j.id
          )) = YEAR(j.tanggal_sidang)
        GROUP BY p.perkara_id, p.nomor_perkara, j.id, j.urutan, j.tanggal_sidang
        ORDER BY comparison_at DESC, p.perkara_id DESC
        """,
        (month_start, next_day),
    )
    compliance_24h["adjournment_inputs"] = cursor.fetchall()

    cursor.execute(
        """
        SELECT p.perkara_id, p.nomor_perkara, x.tanggal_putusan AS event_at,
               MIN(a.datetime) AS comparison_at
        FROM sys_audittrail a
        JOIN perkara_putusan x
          ON x.perkara_id = CAST(SUBSTRING_INDEX(SUBSTRING_INDEX(a.title, '[id=', -1), ']', 1) AS UNSIGNED)
        JOIN perkara p ON p.perkara_id = x.perkara_id
        WHERE a.tablename = 'perkara_putusan'
          AND a.formname = 'UPLOAD E-DOCS PUTUSAN AKHIR'
          AND a.action = 'UNGGAH'
          AND a.title REGEXP '[[]id=[0-9]+[]]$'
          AND a.description LIKE '%%<td>amar_putusan_dok</td>%%'
          AND a.datetime >= %s AND a.datetime < %s
        GROUP BY p.perkara_id, p.nomor_perkara, x.tanggal_putusan,
                 SUBSTRING_INDEX(SUBSTRING_INDEX(a.description, '<td>amar_putusan_dok</td><td>', -1), '</td>', 1)
        ORDER BY comparison_at DESC, p.perkara_id DESC
        """,
        (month_start, next_day),
    )
    compliance_24h["decision_uploads"] = cursor.fetchall()

    cursor.execute(
        """
        SELECT p.perkara_id, p.nomor_perkara, p.tanggal_pendaftaran AS event_at,
               CASE WHEN p.diinput_tanggal > '1000-01-01' THEN p.diinput_tanggal ELSE NULL END AS comparison_at
        FROM perkara p
        WHERE p.tanggal_pendaftaran >= %s AND p.tanggal_pendaftaran < %s
        ORDER BY p.tanggal_pendaftaran DESC, p.perkara_id DESC
        """,
        (month_start, next_day),
    )
    compliance_24h["registration_inputs"] = cursor.fetchall()

    appointment_inputs = []
    appt_specs = (
        ("judge", "perkara_hakim_pn", 10, "hakim_id", " AND a.aktif = 'Y'", "GROUP BY p.perkara_id, p.nomor_perkara"),
        ("clerk", "perkara_panitera_pn", 10, "panitera_id", " AND a.aktif = 'Y'", "GROUP BY p.perkara_id, p.nomor_perkara"),
        ("bailiff", "perkara_jurusita", 10, "jurusita_id", " AND a.aktif = 'Y' AND p.nomor_perkara REGEXP '/Pdt[.]|/Pdt/'", "GROUP BY p.perkara_id, p.nomor_perkara"),
        ("hearing", "perkara_penetapan_hari_sidang", 12, "jadwalsidang_id", "", "GROUP BY a.id, p.perkara_id, p.nomor_perkara"),
    )
    for kind, table, phase, ref_col, extra_where, group_by in appt_specs:
        cursor.execute(
            f"""
            SELECT %s AS kind, p.perkara_id, p.nomor_perkara,
                   MIN(a.tanggal_penetapan) AS event_at,
                   MIN(CASE WHEN a.diinput_tanggal > '1000-01-01' THEN a.diinput_tanggal ELSE NULL END) AS comparison_at
            FROM perkara p
            JOIN {table} a ON a.perkara_id = p.perkara_id
            WHERE a.tanggal_penetapan >= %s AND a.tanggal_penetapan < %s
              AND a.tahapan_id = {phase} AND a.{ref_col} > 0
              {extra_where}
            {group_by}
            ORDER BY event_at DESC, p.perkara_id DESC
            """,
            (kind, month_start, next_day),
        )
        appointment_inputs.extend(cursor.fetchall())
    compliance_24h["appointment_inputs"] = appointment_inputs

    cursor.execute(
        """
        SELECT p.perkara_id, p.nomor_perkara, p.alur_perkara_id, x.proses_id,
               x.tanggal AS event_at,
               CASE WHEN x.diinput_tanggal > '1000-01-01' THEN x.diinput_tanggal ELSE NULL END AS comparison_at
        FROM perkara_proses x
        JOIN perkara p ON p.perkara_id = x.perkara_id
        WHERE x.proses_id IN (210, 218, 220, 300, 410)
          AND x.tanggal >= %s AND x.tanggal < %s
        ORDER BY x.tanggal DESC, p.perkara_id DESC
        """,
        (month_start, next_day),
    )
    compliance_24h["process_inputs"] = cursor.fetchall()

    cursor.execute(
        """
        SELECT p.perkara_id, p.nomor_perkara, x.id AS record_id,
               x.tanggal_surat AS event_at,
               CASE WHEN x.diinput_tanggal > '1000-01-01' THEN x.diinput_tanggal ELSE NULL END AS comparison_at
        FROM penahanan_terdakwa x
        JOIN perkara p ON p.perkara_id = x.perkara_id
        WHERE x.jenis_penahanan_id IN (7, 8)
          AND x.tanggal_surat >= %s AND x.tanggal_surat < %s
        ORDER BY x.tanggal_surat DESC, x.id DESC
        """,
        (month_start, next_day),
    )
    compliance_24h["detention_inputs"] = cursor.fetchall()

    cursor.execute(
        """
        SELECT p.perkara_id, p.nomor_perkara, h.permohonan_pk AS event_at,
               CASE WHEN h.diinput_tanggal > '1000-01-01' THEN h.diinput_tanggal ELSE NULL END AS comparison_at
        FROM perkara_pk h
        JOIN perkara p ON p.perkara_id = h.perkara_id
        WHERE h.permohonan_pk >= %s AND h.permohonan_pk < %s
        ORDER BY h.permohonan_pk DESC, p.perkara_id DESC
        """,
        (month_start, next_day),
    )
    compliance_24h["pk_inputs"] = cursor.fetchall()

    groups["compliance_24h"] = compliance_24h

    all_ids = set()
    for rows in groups.values():
        buckets = rows.values() if isinstance(rows, dict) else [rows]
        for bucket in buckets:
            for row in bucket:
                pid = row.get("perkara_id")
                if pid is not None and int(pid) > 0:
                    all_ids.add(int(pid))
    staff_by_perkara = _fetch_staff_by_perkara(cursor, sorted(all_ids))

    return {
        "today": today_str,
        "month_start": month_start,
        "groups": groups,
        "staff_by_perkara": {str(k): v for k, v in staff_by_perkara.items()},
    }


def read_sicepu_staff(cursor):
    """Fetch distinct active court clerks, bailiffs, and judges from SIPP."""
    queries = [
        (
            "panitera",
            """
            SELECT 'panitera' AS role,
                   TRIM(panitera_nama) AS sipp_name,
                   NULLIF(TRIM(COALESCE(panitera_nip, '')), '') AS sipp_nip,
                   MAX(id) AS latest_id
            FROM perkara_panitera_pn
            WHERE aktif = 'Y' AND TRIM(COALESCE(panitera_nama, '')) <> ''
            GROUP BY TRIM(panitera_nama), NULLIF(TRIM(COALESCE(panitera_nip, '')), '')
            ORDER BY latest_id DESC
            """,
        ),
        (
            "jurusita",
            """
            SELECT 'jurusita' AS role,
                   TRIM(jurusita_nama) AS sipp_name,
                   NULLIF(TRIM(COALESCE(jurusita_nip, '')), '') AS sipp_nip,
                   MAX(id) AS latest_id
            FROM perkara_jurusita
            WHERE aktif = 'Y' AND TRIM(COALESCE(jurusita_nama, '')) <> ''
            GROUP BY TRIM(jurusita_nama), NULLIF(TRIM(COALESCE(jurusita_nip, '')), '')
            ORDER BY latest_id DESC
            """,
        ),
        (
            "hakim",
            """
            SELECT 'hakim' AS role,
                   TRIM(hakim_nama) AS sipp_name,
                   NULLIF(TRIM(COALESCE(hakim_nip, '')), '') AS sipp_nip,
                   MAX(id) AS latest_id
            FROM perkara_hakim_pn
            WHERE aktif = 'Y' AND TRIM(COALESCE(hakim_nama, '')) <> ''
            GROUP BY TRIM(hakim_nama), NULLIF(TRIM(COALESCE(hakim_nip, '')), '')
            ORDER BY latest_id DESC
            """,
        ),
    ]
    staff = []
    seen = set()
    for _, sql in queries:
        cursor.execute(sql)
        for row in cursor.fetchall():
            nip = row.get("sipp_nip")
            key = (row["role"], f"nip:{nip}" if nip else f"name:{row['sipp_name'].lower()}")
            if key in seen:
                continue
            seen.add(key)
            staff.append({
                "role": row["role"],
                "sipp_name": row["sipp_name"],
                "sipp_nip": nip,
            })
    staff.sort(key=lambda item: (item["role"], item["sipp_name"].lower()))
    return {"staff": staff}
