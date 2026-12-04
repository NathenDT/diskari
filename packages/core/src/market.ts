import Papa from "papaparse";
import { z } from "zod";

export const dollarUnits = 10_000;
export const centUnits = 100;
export const minuteMs = 60_000;
export const maxCsvBytes = 1_500_000;
const maxRows = 20_000;
const columns = ["timestamp", "yes_bid_dollars", "yes_ask_dollars", "volume_contracts"] as const;
export const csvTemplate = [
  columns.join(","),
  "2025-03-19T19:00:00Z,0.3200,0.3500,12",
  "2025-03-19T19:01:00Z,0.3300,0.3600,8",
  "2025-03-19T19:02:00Z,0.3400,0.3700,15",
  "2025-03-19T19:03:00Z,0.3700,0.4000,7",
].join("\n") + "\n";

export type Quote = { time: number; yesBid: number; yesAsk: number; volume: number };
export type Market = {
  id: string;
  label: string;
  context: string;
  source: "synthetic" | "import" | "kalshi";
  closeTime: number;
  settlement?: { time: number; outcome: "yes" | "no" };
  quotes: Quote[];
};

const isoTimestamp = z.iso.datetime({ offset: true });

export function parseTimestamp(value: string) {
  const normalized = value.trim();
  return isoTimestamp.safeParse(normalized).success ? Date.parse(normalized) : NaN;
}

export function parseUtcInput(value: string) {
  const text = value.trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(text)) return parseTimestamp(`${text}:00Z`);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?$/.test(text)) return parseTimestamp(`${text}Z`);
  return parseTimestamp(text);
}

export function formatUtcInput(time: number) {
  return new Date(time).toISOString().slice(0, -1).replace(/\.000$/, "");
}

export function formatMoney(units: number, signed = false) {
  const digits = (Math.abs(units) / dollarUnits).toFixed(4).replace(/(\.\d{2}.*?)0+$/, "$1");
  const prefix = units < 0 ? "−" : signed && units > 0 ? "+" : "";
  return `${prefix}$${digits.replace(/\B(?=(\d{3})+\.)/g, ",")}`;
}

export function marketSourceLabel(source: Market["source"]) {
  if (source === "synthetic") return "Sample data";
  if (source === "kalshi") return "Kalshi";
  return "Imported quotes";
}

export function marketSourceShort(source: Market["source"]) {
  if (source === "synthetic") return "sample";
  if (source === "kalshi") return "Kalshi";
  return "CSV";
}

export function dollarUnitsFromText(text: string) {
  const trimmed = text.trim();
  if (!/^(?:\d{1,9}(?:\.\d{0,6})?|\.\d{1,6})$/.test(trimmed)) return NaN;
  const [whole, fraction = ""] = trimmed.split(".");
  const micros = Number(whole) * 1_000_000 + Number(fraction.padEnd(6, "0").slice(0, 6));
  return Math.round(micros / 100);
}

export function priceUnits(text: string) {
  if (!/^(?:\d{1,9}(?:\.\d{0,4})?|\.\d{1,4})$/.test(text.trim())) return NaN;
  const [whole, fraction = ""] = text.trim().split(".");
  return Number(whole) * dollarUnits + Number(fraction.padEnd(4, "0"));
}

export function sideQuote(quote: Quote, side: "yes" | "no") {
  return side === "yes" ? { bid: quote.yesBid, ask: quote.yesAsk } : {
    bid: dollarUnits - quote.yesAsk,
    ask: dollarUnits - quote.yesBid,
  };
}

export type ImportDetails = {
  label: string;
  closeTime: string;
  settlementTime: string;
  outcome: "" | "yes" | "no";
};
export const blankImport: ImportDetails = { label: "", closeTime: "", settlementTime: "", outcome: "" };

export function importMarket(id: string, csv: string, details: ImportDetails): Market {
  if (csv.length > maxCsvBytes) throw new Error("Choose a CSV under 1.5 MB.");
  const label = details.label.trim();
  if (!label || label.length > 80) throw new Error("Enter a market label of 1 to 80 characters.");
  const closeTime = parseUtcInput(details.closeTime);
  if (!Number.isFinite(closeTime)) throw new Error("Enter a valid market close time in UTC.");
  const hasSettlement = Boolean(details.settlementTime.trim() || details.outcome);
  const settlementTime = hasSettlement ? parseUtcInput(details.settlementTime) : 0;
  if (hasSettlement && (!details.outcome || !Number.isFinite(settlementTime) || settlementTime < closeTime)) {
    throw new Error("Enter a settlement outcome and a valid settlement time at or after market close.");
  }

  const result = Papa.parse<string[]>(csv, { delimiter: "," });
  const parseError = result.errors[0];
  if (parseError) throw new Error(`Row ${(parseError.row ?? 0) + 1}: ${parseError.message}`);
  const [header, ...rows] = result.data;
  if (header?.length !== columns.length || new Set(header).size !== columns.length ||
      columns.some((column) => !header.includes(column))) {
    throw new Error(`Use the CSV template headers: ${columns.join(", ")}.`);
  }
  const records = rows.map((row, index) => ({ row, fileRow: index + 2 }))
    .filter(({ row }) => row.length !== 1 || row[0].trim() !== "");
  if (records.length < 2 || records.length > maxRows) throw new Error("Include 2 to 20,000 quote rows.");
  const indexes = columns.map((column) => header.indexOf(column));
  const quotes: Quote[] = [];
  records.forEach(({ row, fileRow }, index) => {
    const invalid = (message: string): never => { throw new Error(`Row ${fileRow}: ${message}`); };
    if (row.length !== columns.length) invalid("Expected four values.");
    const [timestamp, bidText, askText, volumeText] = indexes.map((position) => row[position].trim());
    const time = parseTimestamp(timestamp);
    const yesBid = priceUnits(bidText);
    const yesAsk = priceUnits(askText);
    if (!Number.isFinite(time)) invalid("Use an ISO timestamp with a time zone.");
    if (index && time <= quotes[index - 1].time) invalid("Timestamps must be unique and oldest first.");
    if (time > closeTime) invalid("Quote time is after market close.");
    if (!Number.isFinite(yesBid) || !Number.isFinite(yesAsk) || yesBid > yesAsk || yesAsk > dollarUnits) {
      invalid("Use USD prices between 0 and 1, with bid at or below ask.");
    }
    const volume = Number(volumeText);
    if (!/^\d+(?:\.\d+)?$/.test(volumeText) || !Number.isFinite(volume) || volume > 1_000_000_000) {
      invalid("Enter nonnegative incremental volume in contracts, up to 1 billion.");
    }
    quotes.push({ time, yesBid, yesAsk, volume });
  });
  return {
    id,
    label,
    context: "Imported quotes",
    source: "import",
    closeTime,
    quotes,
    settlement: hasSettlement && details.outcome ? { time: settlementTime, outcome: details.outcome } : undefined,
  };
}

export function marketRange(market: Market) {
  return {
    from: market.quotes[0].time,
    to: market.settlement?.time ?? market.quotes[market.quotes.length - 1].time,
  };
}

// Replay requires the end to be after the start, and the first quote is the start.
// A paper step through that quote ends one millisecond later so the quote is included
// without also including a later quote.
export function paperTimes(market: Market) {
  const first = market.quotes[0]?.time;
  if (first === undefined) return [];
  const times = market.quotes.map((quote) => quote.time === first ? first + 1 : quote.time);
  const end = marketRange(market).to;
  if (end > times[times.length - 1]) times.push(end);
  return times;
}
