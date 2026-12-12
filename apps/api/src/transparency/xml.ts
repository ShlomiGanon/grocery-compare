import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';

/**
 * Streaming reader for the price-transparency files (docs/TRANSPARENCY_NOTES.md): gzip or plain, UTF-8 (with or without BOM),
 * UTF-16LE with BOM, or windows-1255 when the XML declaration says so. The unpacked XML (3-6 MB a file) is never held whole: it is
 * decoded chunk by chunk and cut into one record (<Promotion>, <Store>, <Item>) at a time.
 */

export interface XmlNode {
  name: string;
  children: XmlNode[];
  text: string;
}

async function* bytesOf(source: Uint8Array | AsyncIterable<Uint8Array>): AsyncGenerator<Uint8Array> {
  if (source instanceof Uint8Array) yield source;
  else for await (const c of source) yield c;
}

/** bytes (compressed or not) → decoded text chunks */
export async function* decodeFile(source: Uint8Array | AsyncIterable<Uint8Array>): AsyncGenerator<string> {
  const it = bytesOf(source)[Symbol.asyncIterator]();
  const first = await it.next();
  if (first.done) return;
  const rest = (async function* () {
    yield first.value;
    for (let n = await it.next(); !n.done; n = await it.next()) yield n.value;
  })();
  const gzip = first.value[0] === 0x1f && first.value[1] === 0x8b;
  const plain: AsyncIterable<Uint8Array> = gzip ? Readable.from(rest).pipe(createGunzip()) : rest;

  let decoder: TextDecoder | null = null;
  let head = new Uint8Array(0);
  for await (const chunk of plain) {
    let c = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk as ArrayBufferLike);
    if (!decoder) {
      // enough bytes to see a BOM and the XML declaration
      const joined = new Uint8Array(head.length + c.length);
      joined.set(head);
      joined.set(c, head.length);
      if (joined.length < 200) {
        head = joined;
        continue;
      }
      c = joined;
      decoder = pickDecoder(c);
    }
    const s = decoder.decode(c, { stream: true });
    if (s) yield s;
  }
  if (!decoder && head.length) {
    decoder = pickDecoder(head);
    const s = decoder.decode(head, { stream: true });
    if (s) yield s;
  }
  const tail = decoder?.decode();
  if (tail) yield tail;
}

function pickDecoder(b: Uint8Array): TextDecoder {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le'); // strips the BOM
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be');
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return new TextDecoder('utf-8');
  const decl = /encoding=["']([^"']+)["']/i.exec(new TextDecoder('latin1').decode(b.subarray(0, 200)))?.[1]?.toLowerCase() ?? '';
  return new TextDecoder(decl.includes('1255') ? 'windows-1255' : 'utf-8');
}

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (s: string) =>
  s.indexOf('&') < 0 ? s : s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENT[e] ?? m)));

const TOKEN = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>]*>|<(\/?)([A-Za-z_][\w.:-]*)[^>]*?(\/?)>|([^<]+)/g;

/**
 * Every element called `name` (case-insensitive) as a small tree, one at a time; everything outside such elements is only scanned.
 * Attributes are ignored (these files carry none of interest). Unbalanced closing tags are tolerated.
 */
export async function* records(text: AsyncIterable<string>, name: string): AsyncGenerator<XmlNode> {
  const want = name.toLowerCase();
  let buf = '';
  let stack: XmlNode[] = []; // open elements inside the current record
  function* scan(work: string): Generator<XmlNode> {
    TOKEN.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = TOKEN.exec(work))) {
      if (m[1] !== undefined) {
        if (stack.length) stack[stack.length - 1].text += m[1];
      } else if (m[3]) {
        const tag = m[3];
        if (m[2] === '/') {
          // close up to the matching open element
          let i = stack.length - 1;
          while (i >= 0 && stack[i].name.toLowerCase() !== tag.toLowerCase()) i--;
          if (i < 0) continue;
          const closed = stack[i];
          stack = stack.slice(0, i);
          if (!stack.length) yield closed;
        } else {
          const node: XmlNode = { name: tag, children: [], text: '' };
          if (stack.length) stack[stack.length - 1].children.push(node);
          else if (tag.toLowerCase() !== want) continue;
          if (m[4]) {
            if (!stack.length) yield node;
          } else stack.push(node);
        }
      } else if (m[5] !== undefined && stack.length) stack[stack.length - 1].text += unescape(m[5]);
    }
  }
  for await (const chunk of text) {
    buf += chunk;
    // whole tokens only: text and tags up to the last '<' (a text run, entity or tag cut by the chunk boundary waits for the rest)
    const cut = buf.lastIndexOf('<');
    if (cut <= 0) continue;
    const work = buf.slice(0, cut);
    buf = buf.slice(cut);
    yield* scan(work);
  }
  yield* scan(buf);
}

const lc = (s: string) => s.toLowerCase();
/** all descendants with this (case-insensitive) name */
export function findAll(node: XmlNode, name: string, out: XmlNode[] = []): XmlNode[] {
  for (const c of node.children) {
    if (lc(c.name) === lc(name)) out.push(c);
    findAll(c, name, out);
  }
  return out;
}
/** leaf children → { lower-case name: trimmed text } (first occurrence wins) */
export function leaves(node: XmlNode): Record<string, string> {
  const o: Record<string, string> = {};
  for (const c of node.children) {
    const k = lc(c.name);
    if (!c.children.length && !(k in o)) o[k] = c.text.trim();
  }
  return o;
}
