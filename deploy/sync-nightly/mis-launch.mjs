const url = process.env.SIPP_MIS_URL;
if (!url) throw new Error('URL privat MIS tidak tersedia.');
process.argv.push(`--url=${url}`);
