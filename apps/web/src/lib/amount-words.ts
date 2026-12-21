/**
 * An amount in words, the way it is written on a cheque:
 * 12000.5 becomes "Twelve thousand pesos and 50/100". Safe for client and server.
 */
const ONES = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const SCALES = ["", " thousand", " million", " billion"];

function belowThousand(n: number) {
  const parts: string[] = [];
  if (n >= 100) parts.push(`${ONES[Math.floor(n / 100)]} hundred`);
  const rest = n % 100;
  if (rest >= 20) parts.push(TENS[Math.floor(rest / 10)] + (rest % 10 ? `-${ONES[rest % 10]}` : ""));
  else if (rest) parts.push(ONES[rest]);
  return parts.join(" ");
}

export function amountInWords(amount: number) {
  const cents = Math.round(Math.abs(Number(amount) || 0) * 100);
  let whole = Math.floor(cents / 100);
  const centavos = String(cents % 100).padStart(2, "0");
  const groups: string[] = [];
  for (let i = 0; whole > 0 && i < SCALES.length; i++, whole = Math.floor(whole / 1000)) {
    const g = whole % 1000;
    if (g) groups.unshift(belowThousand(g) + SCALES[i]);
  }
  const words = groups.length ? groups.join(" ") : "zero";
  const pesos = words === "one" ? "peso" : "pesos";
  return `${words.charAt(0).toUpperCase()}${words.slice(1)} ${pesos} and ${centavos}/100`;
}
