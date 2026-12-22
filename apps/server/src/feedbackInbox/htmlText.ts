const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  hellip: "…",
  ndash: "–",
  mdash: "–",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
};

function decodeEntities(text: string): string {
  return text.replace(
    /&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,8}));/gi,
    (match, dec, hex, name) => {
      if (name !== undefined) return ENTITIES[name.toLowerCase()] ?? match;
      const code = dec === undefined ? Number.parseInt(hex, 16) : Number(dec);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    },
  );
}

const HIDDEN = new Set(["style", "script", "head", "title"]);
const BREAKING = /^(?:br|p|div|tr|table|ul|ol|h[1-6]|blockquote|hr|section|article|pre)$/;

/** The readable text of an email's HTML. One pass, since anyone can send the input. */
export function htmlToText(html: string): string {
  let text = "";
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf("<", at);
    if (open === -1) {
      text += html.slice(at);
      break;
    }
    text += html.slice(at, open);
    if (html.startsWith("<!--", open)) {
      const end = html.indexOf("-->", open + 4);
      if (end === -1) break;
      at = end + 3;
      continue;
    }
    const tag = /^<(\/?)([a-z][a-z\d]*)/i.exec(html.slice(open, open + 16));
    if (tag === null && html[open + 1] !== "!" && html[open + 1] !== "/") {
      text += "<";
      at = open + 1;
      continue;
    }
    const close = html.indexOf(">", open);
    if (close === -1) break;
    at = close + 1;
    const name = tag?.[2]?.toLowerCase() ?? "";
    if (HIDDEN.has(name) && tag?.[1] === "") {
      const ending = new RegExp(`</${name}`, "gi");
      ending.lastIndex = at;
      const end = ending.exec(html);
      if (end === null) break;
      at = end.index;
    } else if (name === "li") {
      if (tag?.[1] === "") text += "\n- ";
    } else if (BREAKING.test(name)) {
      text += "\n";
    } else if (name === "td" || name === "th") {
      text += " ";
    }
  }
  return decodeEntities(text)
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
