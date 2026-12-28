/* The code an authenticator app shows, from the text key that someone can type into it (RFC 6238). */
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export async function totp(key, at = Date.now()) {
  const bits = [...key.replace(/\s/g, '')].map(c => LETTERS.indexOf(c).toString(2).padStart(5, '0')).join('');
  const bytes = Uint8Array.from(bits.match(/.{8}/g), b => parseInt(b, 2));
  const counter = new DataView(new ArrayBuffer(8));
  counter.setBigUint64(0, BigInt(Math.floor(at / 30_000)));
  const hmac = await crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const mac = new DataView(await crypto.subtle.sign('HMAC', hmac, counter.buffer));
  return String((mac.getUint32(mac.getUint8(19) & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
export const keyIn = uri => new URL(uri).searchParams.get('secret');
