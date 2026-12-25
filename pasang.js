/* Dijalankan Vercel setiap kali deploy. Tugasnya membuka website.zip dan menaruh isinya di tempat yang dibaca Vercel.
   Tidak perlu diubah. Untuk memperbarui website, cukup ganti website.zip. */
const [fs, path, zlib] = ['fs', 'path', 'zlib'].map(n => process.getBuiltinModule('node:' + n));
const HASIL = path.resolve('.vercel/output');

function berhenti(...pesan) {
  console.error(['', 'GAGAL MEMASANG WEBSITE', ...pesan, ''].join('\n'));
  process.exit(1);
}

/** Baca daftar isi zip. Isinya baru dibuka saat diminta. */
function bukaZip(b, nama) {
  let e = b.length - 22;
  while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error(`${nama} rusak atau tidak terunggah utuh.`);
  const isi = new Map();
  let baru = 0;
  for (let n = b.readUInt16LE(e + 10), p = b.readUInt32LE(e + 16); n > 0; n--) {
    if (b.readUInt32LE(p) !== 0x02014b50) throw new Error(`${nama} rusak atau tidak terunggah utuh.`);
    const cara = b.readUInt16LE(p + 10), waktu = b.readUInt16LE(p + 14) * 65536 + b.readUInt16LE(p + 12), crc = b.readUInt32LE(p + 16);
    const kecil = b.readUInt32LE(p + 20), asli = b.readUInt32LE(p + 24), pn = b.readUInt16LE(p + 28), awal = b.readUInt32LE(p + 42);
    const berkas = b.toString('utf8', p + 46, p + 46 + pn).replace(/\\/g, '/');
    p += 46 + pn + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
    if (berkas.endsWith('/') || berkas.startsWith('__MACOSX/')) continue;
    baru = Math.max(baru, waktu);
    isi.set(berkas, () => {
      const d = awal + 30 + b.readUInt16LE(awal + 26) + b.readUInt16LE(awal + 28), mentah = b.subarray(d, d + kecil);
      const x = cara === 8 ? zlib.inflateRawSync(mentah) : mentah;
      if (![0, 8].includes(cara) || x.length !== asli || (zlib.crc32 && zlib.crc32(x) !== crc)) throw new Error(`${berkas} di dalam ${nama} rusak.`);
      return x;
    });
  }
  return { isi, baru, nama };
}

/** Isi website bisa berada langsung di zip, di dalam satu folder, atau di zip lain yang terbungkus. */
function cariWebsite(b, nama, dalam = 0) {
  const z = bukaZip(b, nama), tanda = [...z.isi.keys()].find(k => /(^|\/)api\/toko\.js$/.test(k));
  if (tanda) {
    const awalan = tanda.slice(0, -'api/toko.js'.length);
    z.isi = new Map([...z.isi].filter(([k]) => k.startsWith(awalan)).map(([k, v]) => [k.slice(awalan.length), v]));
    return [z];
  }
  return dalam ? [] : [...z.isi].filter(([k]) => /\.zip$/i.test(k)).flatMap(([k, v]) => cariWebsite(v(), `${nama}, ${k}`, 1));
}

const semua = fs.readdirSync('.').filter(n => /\.zip$/i.test(n));
if (!semua.length) berhenti('Tidak ada berkas zip di repository ini.', 'Unggah website.zip di halaman depan repository, sejajar dengan pasang.js. Jangan di dalam folder.');

const rusak = [], ada = semua.flatMap(n => { try { return cariWebsite(fs.readFileSync(n), n); } catch (x) { rusak.push(x.message); return []; } });
if (!ada.length) berhenti(...(rusak.length ? [...rusak, 'Hapus zip itu dari repository, lalu unggah ulang.'] : [`${semua.join(', ')} bukan berkas website toko.`, 'Unggah website.zip yang asli, tanpa mengubah isinya.']));

// Kalau ada beberapa, misalnya website.zip dan website (1).zip, yang dipakai yang isinya paling baru.
const z = ada.sort((a, b) => b.baru - a.baru)[0];

try {
  const ambil = n => { const f = z.isi.get(n); if (!f) throw new Error(`${n} tidak ada di dalam ${z.nama}. Zip-nya tidak lengkap.`); return f(); };
  const tulis = (n, d) => {
    const ke = path.join(HASIL, n);
    if (!ke.startsWith(HASIL + path.sep)) throw new Error('Nama berkas di dalam zip tidak wajar: ' + n);
    fs.mkdirSync(path.dirname(ke), { recursive: true }); fs.writeFileSync(ke, d);
  };
  fs.rmSync(HASIL, { recursive: true, force: true });

  const { keterangan, ...rute } = JSON.parse(ambil('rute.json'));
  tulis('config.json', JSON.stringify(rute, null, 2));

  const nama = [...z.isi.keys()], umum = nama.filter(n => n.startsWith('public/')), api = nama.filter(n => /^api\/[^/]+\.js$/.test(n)), fungsi = api.filter(n => !n.startsWith('api/_'));
  for (const n of umum) tulis('static/' + n.slice(7), ambil(n));
  for (const f of fungsi) {
    const t = `functions/${f.slice(0, -3)}.func/`;
    for (const n of [...api, 'index.html', 'package.json']) if (n === f || !fungsi.includes(n)) tulis(t + n, ambil(n));
    tulis(t + '.vc-config.json', JSON.stringify({ runtime: `nodejs${process.versions.node.split('.')[0]}.x`, handler: f, launcherType: 'Nodejs', shouldAddHelpers: true, shouldAddSourcemapSupport: false, regions: ['sin1'] }, null, 2));
  }

  // Repository yang masih punya folder api dari cara lama: Vercel lebih memilih folder itu daripada zip. Jadi isinya disamakan dulu.
  // Hanya di server Vercel, supaya tidak menimpa apa pun kalau skrip ini dijalankan di komputer sendiri.
  if (process.env.VERCEL && fs.existsSync('api')) {
    for (const n of fs.readdirSync('api')) if (n.endsWith('.js') && !z.isi.has('api/' + n)) fs.rmSync(path.join('api', n));
    for (const n of [...api, 'index.html', 'package.json']) fs.writeFileSync(n, ambil(n));
    console.log('Folder api yang lama ikut diperbarui. Folder api dan public boleh dihapus dari repository.');
  }
  console.log(`Website terpasang dari ${z.nama}: ${umum.length} berkas tampilan, ${fungsi.length} fungsi server.`);
} catch (x) { berhenti(x.message, 'Hapus zip itu dari repository, lalu unggah ulang.'); }

// Deploy tetap jalan tanpa ini, tetapi panel admin belum bisa dibuka.
const kunci = (process.env.SUPABASE_SECRET_KEY || '').trim(), kode = (process.env.KODE_PEMASANGAN || '').trim(), kurang = [];
if (!kunci) kurang.push('SUPABASE_SECRET_KEY belum diisi.');
else if (kunci.startsWith('sb_publishable_')) kurang.push('SUPABASE_SECRET_KEY terisi publishable key. Yang dibutuhkan secret key, diawali sb_secret_.');
if (kode.length < 8) kurang.push(kode ? 'KODE_PEMASANGAN kurang dari 8 karakter.' : 'KODE_PEMASANGAN belum diisi.');
if (kurang.length) console.warn(['', 'PERHATIAN', ...kurang, 'Isi di Settings, Environment Variables, lalu Redeploy. Sampai itu selesai, panel admin belum bisa dipakai.', ''].join('\n'));
