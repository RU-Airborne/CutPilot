// BalsaNest uses the PDF stem as its default engraving text.
export function validLabel(name: string) {
  return (
    name.length > 0 &&
    name.length <= 70 &&
    name === name.trim() &&
    !/[<>:"/\\|?*\x00-\x1f]|^\.|\.$|\.pdf$|^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)|^[=+@-]/i.test(name)
  );
}
