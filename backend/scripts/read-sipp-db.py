"""Read SIPP through dedicated SSH/DB accounts. Emit JSON only; never SQL from input."""
import ctypes
from ctypes import wintypes
from datetime import date, datetime, timedelta
from decimal import Decimal
import json
import os
from pathlib import Path
import sys

import paramiko
import pymysql


class Blob(ctypes.Structure):
    _fields_ = [("size", wintypes.DWORD), ("data", ctypes.POINTER(ctypes.c_byte))]


def credentials():
    if sys.platform != 'win32':
        path = Path(os.environ['NATUNASAKTI_DB_CONFIG'])
        with path.open(encoding='utf-8') as stream:
            stat = os.fstat(stream.fileno())
            if stat.st_uid != os.getuid() or stat.st_mode & 0o077:
                raise PermissionError('SIPP config must be owned by the service account and private')
            return {'db_user': 'natunasakti_ro', 'db_database': 'sipp32', 'db_password': json.load(stream)['db_password']}
    path = Path(os.environ["LOCALAPPDATA"]) / "NatunaSakti" / "access" / "credentials.dpapi"
    encrypted = path.read_bytes()
    buffer = ctypes.create_string_buffer(encrypted)
    source = Blob(len(encrypted), ctypes.cast(buffer, ctypes.POINTER(ctypes.c_byte)))
    result = Blob()
    if not ctypes.windll.crypt32.CryptUnprotectData(
        ctypes.byref(source), None, None, None, None, 1, ctypes.byref(result)
    ):
        raise ctypes.WinError()
    try:
        config = json.loads(ctypes.string_at(result.data, result.size))
    finally:
        ctypes.windll.kernel32.LocalFree(result.data)
    if (config["ssh_user"], config["db_user"], config["db_host"], config["db_port"], config["db_database"]) != (
        "natunasakti_tunnel", "natunasakti_ro", "127.0.0.1", 3306, "sipp32"
    ):
        raise ValueError("Dedicated restricted SIPP accounts required")
    return config


def encode(value):
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, timedelta):
        seconds = int(value.total_seconds())
        sign = '-' if seconds < 0 else ''
        hours, remainder = divmod(abs(seconds), 3600)
        minutes, seconds = divmod(remainder, 60)
        return f'{sign}{hours:02}:{minutes:02}:{seconds:02}'
    if isinstance(value, Decimal):
        return str(value)
    raise TypeError("Unsupported DB value")


def read_eis_audit(cursor, kind, start, end):
    if kind == 'witness':
        cursor.execute("""
            SELECT w.id,w.perkara_id,p.nomor_perkara,w.nama,w.jenis_saksi,w.diinput_tanggal,
                w.urutan > 0 AS has_order,w.saksi_pihak_ke > 0 AS has_side,
                w.jenis_pihak_id > 0 AS has_party_type,
                EXISTS(SELECT 1 FROM pihak x WHERE x.id=w.pihak_id) AS has_party,
                TRIM(COALESCE(w.alamat,'')) <> '' AS has_address,
                COUNT(k.id) AS qa_count,
                SUM(CASE WHEN k.id IS NOT NULL AND TRIM(COALESCE(k.pertanyaan,'')) <> ''
                    AND TRIM(COALESCE(k.jawaban,'')) <> '' THEN 1 ELSE 0 END) AS qa_complete
            FROM perkara_pihak5 w
            JOIN perkara p ON p.perkara_id=w.perkara_id
            LEFT JOIN perkara_keterangan_saksi k ON k.perkara_id=w.perkara_id AND k.saksi_id=w.id
            WHERE w.diinput_tanggal >= %s AND w.diinput_tanggal < %s
            GROUP BY w.id,w.perkara_id,p.nomor_perkara,w.nama,w.jenis_saksi,w.diinput_tanggal,
                w.urutan,w.saksi_pihak_ke,w.jenis_pihak_id,w.pihak_id,w.alamat
            ORDER BY w.diinput_tanggal,w.id
        """, (start, end))
        entries = cursor.fetchall()
        cursor.execute("""
            SELECT MIN(j.id) AS id,p.perkara_id,p.nomor_perkara,MIN(j.tanggal_sidang) AS tanggal_sidang,
                MIN(j.agenda) AS agenda,
                (SELECT COUNT(*) FROM perkara_pihak5 w WHERE w.perkara_id=p.perkara_id) AS witness_count,
                (SELECT COUNT(*) FROM perkara_pihak5 w WHERE w.perkara_id=p.perkara_id
                    AND TRIM(COALESCE(w.nama,'')) <> '') AS named_count,
                (SELECT MIN(w.diinput_tanggal) FROM perkara_pihak5 w WHERE w.perkara_id=p.perkara_id
                    AND TRIM(COALESCE(w.nama,'')) <> '' AND w.diinput_tanggal > '1000-01-01') AS first_witness_input_at
            FROM perkara_jadwal_sidang j JOIN perkara p ON p.perkara_id=j.perkara_id
            WHERE j.tanggal_sidang >= %s AND j.tanggal_sidang < %s
                AND LOWER(j.agenda) REGEXP '[[:<:]]saksi[[:>:]]'
            GROUP BY p.perkara_id,p.nomor_perkara
            ORDER BY tanggal_sidang,p.nomor_perkara
        """, (start, end))
        return {'entries': entries, 'hearings': cursor.fetchall()}
    else:
        cursor.execute("""
            SELECT j.id,j.perkara_id,p.nomor_perkara,j.tanggal_sidang,j.agenda,
                CASE WHEN TRIM(COALESCE(j.edoc_bas,'')) IN ('','0','-') THEN 'empty'
                     WHEN TRIM(j.edoc_bas) REGEXP '[.][[:alnum:]]{2,5}$' THEN 'registered'
                     ELSE 'unknown' END AS upload_state,
                NULLIF(TRIM(COALESCE(j.edoc_bas,'')),'') AS doc_path,
                EXISTS(SELECT 1 FROM template_perkara_bas b WHERE b.perkara_id=j.perkara_id
                    AND b.sidang_id=j.id AND TRIM(COALESCE(b.isian,'')) <> '') AS has_template_content,
                EXISTS(SELECT 1 FROM perkara_jadwal_sidang_detil d WHERE d.perkara_id=j.perkara_id
                    AND d.sidang_id=j.id AND TRIM(COALESCE(d.uraian,'')) <> '') AS has_hearing_detail,
                EXISTS(SELECT 1 FROM template_perkara_bas_detil_tanya_jawab b WHERE b.perkara_id=j.perkara_id
                    AND b.sidang_id=j.id AND (TRIM(COALESCE(b.pertanyaan_t,'')) <> ''
                    OR TRIM(COALESCE(b.jawaban_t,'')) <> '')) AS has_template_qa,
                EXISTS(SELECT 1 FROM template_perkara_bas_penutup b WHERE b.perkara_id=j.perkara_id
                    AND b.sidang_id=j.id AND TRIM(COALESCE(b.redaksi,'')) <> '') AS has_template_closing
            FROM perkara_jadwal_sidang j JOIN perkara p ON p.perkara_id=j.perkara_id
            WHERE j.tanggal_sidang >= %s AND j.tanggal_sidang < %s
            ORDER BY j.tanggal_sidang,j.id
        """, (start, end))
    return cursor.fetchall()


def audit_bounds(period, cutoff=None):
    if len(period) != 7 or period[4] != '-' or not (period[:4] + period[5:]).isascii() or not (period[:4] + period[5:]).isdigit():
        raise ValueError('Invalid audit period')
    start = date.fromisoformat(period + '-01')
    end = (start.replace(day=28) + timedelta(days=4)).replace(day=1)
    if cutoff is not None:
        limit = date.fromisoformat(cutoff) + timedelta(days=1)
        end = min(end, limit)
    return start.isoformat(), end.isoformat()

def _pick_presiding_hakim(hakim_list):
    if not hakim_list:
        return None
    for h in hakim_list:
        role = str(h.get('jabatan_hakim_nama') or '').lower()
        if 'ketua' in role or 'tunggal' in role:
            return h.get('hakim_nama')
    return hakim_list[0].get('hakim_nama')


def read_case_staff_by_nomor(cursor, nomor_list):
    clean_nomors = []
    seen = set()
    for raw in nomor_list or []:
        if not isinstance(raw, str):
            continue
        s = raw.strip()
        if not s or len(s) > 120 or s in seen:
            continue
        seen.add(s)
        clean_nomors.append(s)
    if not clean_nomors:
        return {}

    case_rows = []
    for i in range(0, len(clean_nomors), 200):
        chunk = clean_nomors[i:i + 200]
        placeholders = ', '.join(['%s'] * len(chunk))
        cursor.execute(
            f"SELECT perkara_id, nomor_perkara, jenis_perkara_nama FROM perkara WHERE nomor_perkara IN ({placeholders})",
            tuple(chunk),
        )
        case_rows.extend(cursor.fetchall() or [])

    perkara_ids = list({int(r['perkara_id']) for r in case_rows if r.get('perkara_id') is not None})
    staff_by_pid = {}
    if perkara_ids:
        from sicepu_sipp import _fetch_staff_by_perkara
        for i in range(0, len(perkara_ids), 200):
            staff_by_pid.update(_fetch_staff_by_perkara(cursor, perkara_ids[i:i + 200]))

    staff_map = {}
    for row in case_rows:
        pid = int(row['perkara_id'])
        st = staff_by_pid.get(pid, {})
        pp_list = st.get('panitera') or []
        js_list = st.get('jurusita') or []
        hakim_list = st.get('hakim') or []
        staff_map[row['nomor_perkara']] = {
            'hakim': _pick_presiding_hakim(hakim_list),
            'pp': pp_list[0].get('panitera_nama') if pp_list else None,
            'js': js_list[0].get('jurusita_nama') if js_list else None,
            'jenis': row.get('jenis_perkara_nama') or None,
        }
    return staff_map


def read_eis_batch(cursor, start, end):
    from eis_compliance_appeals import RULES as appeals
    from eis_compliance_casework import RULES as casework
    from eis_compliance_events import RULES as events
    from eis_compliance_fit import RULES as fit
    from eis_compliance_kinerja import RULES as kinerja

    all_rules = appeals | casework | events | fit | kinerja
    compliance_out = {}
    all_nomors = []

    for key, rule in all_rules.items():
        if rule.get('params', True):
            cursor.execute(rule['sql'], (start, end))
        else:
            cursor.execute(rule['sql'])
        rows = cursor.fetchall() or []
        compliance_out[key] = {'basis': rule['basis'], 'mode': rule['mode'], 'rows': rows}
        for r in rows:
            if isinstance(r, dict) and r.get('nomor_perkara'):
                all_nomors.append(r['nomor_perkara'])

    witness_out = read_eis_audit(cursor, 'witness', start, end)
    bas_out = read_eis_audit(cursor, 'bas', start, end)
    for r in witness_out.get('entries') or []:
        if r.get('nomor_perkara'):
            all_nomors.append(r['nomor_perkara'])
    for r in witness_out.get('hearings') or []:
        if r.get('nomor_perkara'):
            all_nomors.append(r['nomor_perkara'])
    for r in bas_out or []:
        if r.get('nomor_perkara'):
            all_nomors.append(r['nomor_perkara'])

    staff_map = read_case_staff_by_nomor(cursor, all_nomors)
    return {
        'compliance': compliance_out,
        'audits': {'witness': witness_out, 'bas': bas_out},
        'staff': staff_map,
    }


def read_snapshot(nomor=None, schema_only=False, audit=None, compliance=None, sicepu=None, eis_batch=None):
    config = credentials()
    ssh = None
    db = None
    try:
        if sys.platform == 'win32':
            ssh = paramiko.SSHClient()
            ssh.load_host_keys(str(Path.home() / '.ssh' / 'known_hosts'))
            ssh.set_missing_host_key_policy(paramiko.RejectPolicy())
            key = paramiko.Ed25519Key.from_private_key_file(
                config['ssh_key_path'], password=config['ssh_key_passphrase']
            )
            ssh.connect(
                config['ssh_host'], port=config['ssh_port'], username=config['ssh_user'],
                pkey=key, look_for_keys=False, allow_agent=False, timeout=10, auth_timeout=10,
            )
            channel = ssh.get_transport().open_channel(
                'direct-tcpip', (config['db_host'], config['db_port']), ('127.0.0.1', 0), timeout=10
            )
        db = pymysql.connect(
            host='127.0.0.1', user=config['db_user'], password=config['db_password'],
            database=config['db_database'], charset='utf8mb4', defer_connect=ssh is not None,
            autocommit=False, read_timeout=30, write_timeout=10,
            cursorclass=pymysql.cursors.DictCursor,
        )
        if ssh is not None:
            db.connect(sock=channel)
        # MariaDB 5.5 has no READ ONLY transaction modifier; the account grants
        # enforce read-only access. This reader issues fixed SELECTs only.
        with db.cursor() as cursor:
            cursor.execute("START TRANSACTION WITH CONSISTENT SNAPSHOT")
            if compliance is not None:
                rule, start, end = compliance
                if rule.get('params', True):
                    cursor.execute(rule['sql'], (start, end))
                else:
                    cursor.execute(rule['sql'])
                rows = cursor.fetchall() or []
                staff = read_case_staff_by_nomor(cursor, [r.get('nomor_perkara') for r in rows if isinstance(r, dict)])
                result = {'basis': rule['basis'], 'mode': rule['mode'], 'rows': rows, 'staff': staff}
                db.rollback()
                return result
            if audit is not None:
                rows = read_eis_audit(cursor, *audit)
                if audit[0] == 'witness':
                    nomors = [r.get('nomor_perkara') for r in rows.get('entries') or []] + [r.get('nomor_perkara') for r in rows.get('hearings') or []]
                    rows['staff'] = read_case_staff_by_nomor(cursor, nomors)
                elif isinstance(rows, list):
                    staff_map = read_case_staff_by_nomor(cursor, [r.get('nomor_perkara') for r in rows if isinstance(r, dict)])
                    for r in rows:
                        if isinstance(r, dict) and r.get('nomor_perkara'):
                            st = staff_map.get(r['nomor_perkara'])
                            if st:
                                r['staff'] = st
                db.rollback()
                return rows
            if eis_batch is not None:
                result = read_eis_batch(cursor, *eis_batch)
                db.rollback()
                return result
            if sicepu is not None:
                from sicepu_sipp import read_sicepu_audit, read_sicepu_case, read_sicepu_check, read_sicepu_staff
                action, payload = sicepu
                if action == 'check':
                    rows = read_sicepu_check(cursor, payload)
                elif action == 'case':
                    nomor_arg, date_arg = payload
                    rows = read_sicepu_case(cursor, nomor_arg, date_arg)
                elif action == 'audit':
                    rows = read_sicepu_audit(cursor, payload)
                elif action == 'full':
                    rows = {
                        'check': read_sicepu_check(cursor, payload),
                        'audit': read_sicepu_audit(cursor, payload[0]),
                    }
                elif action == 'staff':
                    rows = read_sicepu_staff(cursor)
                else:
                    raise ValueError('Unsupported Si Cepu action')
                db.rollback()
                return rows
            if schema_only:
                cursor.execute(
                    "SELECT TABLE_NAME AS table_name,COLUMN_NAME AS column_name,"
                    "COLUMN_TYPE AS column_type,IS_NULLABLE AS is_nullable "
                    "FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() "
                    "ORDER BY TABLE_NAME,ORDINAL_POSITION"
                )
                columns = cursor.fetchall()
                db.rollback()
                return columns
            where = " WHERE nomor_perkara=%s" if nomor else ""
            params = (nomor,) if nomor else ()
            cursor.execute(
                "SELECT perkara_id,nomor_perkara,tanggal_pendaftaran,jenis_perkara_nama,"
                "pihak1_text,pihak2_text,pihak3_text,pihak4_text,para_pihak,pihak_dipublikasikan,"
                "tahapan_terakhir_text,proses_terakhir_text FROM perkara" + where + " ORDER BY perkara_id",
                params,
            )
            perkara = cursor.fetchall()
            queries = {
                "jadwal": "SELECT j.perkara_id,j.id,j.tanggal_sidang,j.jam_sidang,j.sampai_jam,j.agenda,j.ruangan,j.alasan_ditunda FROM perkara_jadwal_sidang j",
                "putusan": "SELECT j.perkara_id,j.tanggal_putusan,j.status_putusan_nama,j.status_putusan_text,j.amar_putusan,j.tanggal_minutasi,j.tanggal_bht FROM perkara_putusan j",
                "terdakwa": "SELECT j.perkara_id,j.id,j.tanggal_putusan,j.status_putusan_text,j.durasi_nominal,j.satuan,j.keterangan_putusan FROM perkara_putusan_terdakwa j",
            }
            queries["hakim"] = "SELECT j.id,j.perkara_id,j.tahapan_id,j.tanggal_penetapan,j.urutan,j.jabatan_hakim_id,j.jabatan_hakim_nama,j.hakim_id,j.hakim_nama,j.aktif,j.tanggal_tidak_aktif,j.diganti_oleh_id FROM sipp32.perkara_hakim_pn j"
            queries["panitera"] = "SELECT j.id,j.perkara_id,j.tahapan_id,j.tanggal_penetapan,j.urutan,j.panitera_id,j.panitera_nama,j.aktif,j.tanggal_tidak_aktif,j.diganti_oleh_id FROM sipp32.perkara_panitera_pn j"
            result = {"perkara": perkara}
            for name, query in queries.items():
                if nomor:
                    query += " INNER JOIN perkara p ON p.perkara_id=j.perkara_id WHERE p.nomor_perkara=%s"
                query += " ORDER BY j.perkara_id"
                if name == "jadwal":
                    query += ",j.tanggal_sidang,j.id"
                cursor.execute(query, params)
                result[name] = cursor.fetchall()
        db.rollback()
        return result
    finally:
        if db is not None:
            db.close()
        if ssh is not None:
            ssh.close()


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        if sys.argv[1:] == ['--schema']:
            json.dump(read_snapshot(schema_only=True), sys.stdout, ensure_ascii=False)
            sys.exit(0)
        if len(sys.argv) == 3 and sys.argv[1] == '--eis-batch':
            json.dump(read_snapshot(eis_batch=audit_bounds(sys.argv[2])), sys.stdout, ensure_ascii=False, default=encode)
            sys.exit(0)
        if len(sys.argv) == 4 and sys.argv[1] == '--eis-audit' and sys.argv[2] in ('witness', 'bas'):
            audit = (sys.argv[2], *audit_bounds(sys.argv[3]))
            json.dump(read_snapshot(audit=audit), sys.stdout, ensure_ascii=False, default=encode)
            sys.exit(0)
        if len(sys.argv) in (4, 5) and sys.argv[1] == '--eis-compliance':
            from eis_compliance_appeals import RULES as appeals
            from eis_compliance_casework import RULES as casework
            from eis_compliance_events import RULES as events
            from eis_compliance_fit import RULES as fit
            from eis_compliance_kinerja import RULES as kinerja
            rule = (appeals | casework | events | fit | kinerja)[sys.argv[2]]
            cutoff = sys.argv[4] if len(sys.argv) == 5 else None
            json.dump(read_snapshot(compliance=(rule, *audit_bounds(sys.argv[3], cutoff))),
                      sys.stdout, ensure_ascii=False, default=encode)
            sys.exit(0)
        if sys.argv[1:] == ['--sicepu-staff']:
            json.dump(read_snapshot(sicepu=('staff', None)), sys.stdout, ensure_ascii=False, default=encode)
            sys.exit(0)
        if len(sys.argv) in (3, 4) and sys.argv[1] == '--sicepu-check':
            dates = sys.argv[2:]
            json.dump(read_snapshot(sicepu=('check', dates)), sys.stdout, ensure_ascii=False, default=encode)
            sys.exit(0)
        if len(sys.argv) == 4 and sys.argv[1] == '--sicepu-case':
            json.dump(read_snapshot(sicepu=('case', (sys.argv[2], sys.argv[3]))), sys.stdout, ensure_ascii=False, default=encode)
            sys.exit(0)
        if len(sys.argv) == 3 and sys.argv[1] == '--sicepu-audit':
            json.dump(read_snapshot(sicepu=('audit', sys.argv[2])), sys.stdout, ensure_ascii=False, default=encode)
            sys.exit(0)
        if len(sys.argv) in (3, 4) and sys.argv[1] == '--sicepu-full':
            dates = sys.argv[2:]
            json.dump(read_snapshot(sicepu=('full', dates)), sys.stdout, ensure_ascii=False, default=encode)
            sys.exit(0)
        if sys.argv[1:]:
            raise ValueError('Unsupported argument')
        request = json.load(sys.stdin)
        nomor = request.get("nomor")
        if nomor is not None and (not isinstance(nomor, str) or not 1 <= len(nomor) <= 250):
            raise ValueError("Invalid perkara number")
        json.dump(read_snapshot(nomor), sys.stdout, ensure_ascii=False, default=encode)
    except Exception as error:
        # Keep credentials and potentially sensitive server error text out of API/logs.
        print("SIPP DB read failed (" + type(error).__name__ + ")", file=sys.stderr)
        sys.exit(1)
