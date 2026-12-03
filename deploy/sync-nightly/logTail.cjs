const fs = require('node:fs');
const { StringDecoder } = require('node:string_decoder');

module.exports = function logTail(file, offset = 0) {
    let carry = '';
    let decoder = new StringDecoder('utf8');
    return function read(final = false) {
        let fd;
        try {
            fd = fs.openSync(file, 'r');
        } catch (error) {
            if (error.code === 'ENOENT') return '';
            throw error;
        }
        try {
            const size = fs.fstatSync(fd).size;
            if (size < offset) {
                offset = 0;
                carry = '';
                decoder = new StringDecoder('utf8');
            }
            if (size > offset) {
                const buffer = Buffer.allocUnsafe(Math.min(size - offset, 64 * 1024));
                while (offset < size) {
                    const len = fs.readSync(fd, buffer, 0, Math.min(buffer.length, size - offset), offset);
                    if (!len) break;
                    carry += decoder.write(buffer.subarray(0, len));
                    offset += len;
                }
            }
            if (final) {
                const result = carry + decoder.end();
                carry = '';
                return result;
            }
            const end = carry.lastIndexOf('\n') + 1;
            const complete = carry.slice(0, end);
            carry = carry.slice(end);
            return complete;
        } finally {
            fs.closeSync(fd);
        }
    };
};
