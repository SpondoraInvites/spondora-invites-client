export interface DateTimeContext {
  timeZone: string;
  offset: string;
  previousCalEnd?: string;
}

export interface DerivedDateTime {
  iso: string;
  calDate: string;
  calStart: string;
  calEnd: string;
  dateEn: string;
  timeEn: string;
  dateBn: string;
  timeBn: string;
}

export interface DerivedRsvpDeadline {
  deadlineEn: string;
  deadlineBn: string;
  endOfDay: string;
}

function banglaDayPart(hour: number): string {
  if (hour >= 20 || hour < 5) return "রাত";
  if (hour < 12) return "সকাল";
  if (hour < 16) return "দুপুর";
  if (hour < 18) return "বিকেল";
  return "সন্ধ্যা";
}

function displayDate(
  iso: string,
  timeZone: string,
  locale: "en-GB" | "bn-BD",
  weekday = false,
): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    ...(weekday ? { weekday: "long" as const } : {}),
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(iso));
}

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function displayDateToIso(display: string): string {
  const match = /^(\d{1,2}) ([A-Za-z]+) (\d{4})$/.exec(display.trim());
  if (!match) return "";
  const [, day, month, year] = match;
  const index = MONTH_NAMES.indexOf(month!);
  if (index < 0) return "";
  return `${year}-${String(index + 1).padStart(2, "0")}-${day!.padStart(2, "0")}`;
}

function defaultCalEnd(calStart: string): string {
  const [h = 0, m = 0] = calStart.split(":").map(Number);
  const minutes = h * 60 + m + 180;
  if (minutes >= 24 * 60) return "23:59";
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export function deriveDateTime(local: string, ctx: DateTimeContext): DerivedDateTime {
  const calDate = local.slice(0, 10);
  const calStart = local.slice(11, 16);
  const iso = `${calDate}T${calStart}:00${ctx.offset}`;
  const hour = Number(calStart.slice(0, 2));

  const calEnd =
    ctx.previousCalEnd && ctx.previousCalEnd > calStart
      ? ctx.previousCalEnd
      : defaultCalEnd(calStart);

  const numeralsBn = new Intl.DateTimeFormat("bn-BD", {
    timeZone: ctx.timeZone,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  })
    .format(new Date(iso))
    .replace(/\s*[AP]M\s*$/i, "")
    .trim();

  return {
    iso,
    calDate,
    calStart,
    calEnd,
    dateEn: displayDate(iso, ctx.timeZone, "en-GB", true),
    timeEn: new Intl.DateTimeFormat("en-US", {
      timeZone: ctx.timeZone,
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }).format(new Date(iso)),
    dateBn: displayDate(iso, ctx.timeZone, "bn-BD", true),
    timeBn: `${banglaDayPart(hour)} ${numeralsBn}`,
  };
}

export function deriveRsvpDeadline(
  date: string,
  ctx: Pick<DateTimeContext, "timeZone" | "offset">,
): DerivedRsvpDeadline {
  const iso = `${date}T12:00:00${ctx.offset}`;
  return {
    deadlineEn: displayDate(iso, ctx.timeZone, "en-GB"),
    deadlineBn: displayDate(iso, ctx.timeZone, "bn-BD"),
    endOfDay: `${date}T23:59:00${ctx.offset}`,
  };
}

export interface DerivedTargets {
  config: [string[], string][];
  translations: [string[], string][];
}

export function dateTargets(
  d: DerivedDateTime,
  options: { events?: boolean } = {},
): DerivedTargets {
  const showEvents = options.events ?? true;
  return {
    config: [
      [["dateDisplay"], d.dateEn],
      ...(showEvents
        ? ([
            [["events", "0", "date"], d.dateEn],
            [["events", "0", "time"], d.timeEn],
            [["events", "0", "calDate"], d.calDate],
            [["events", "0", "calStart"], d.calStart],
            [["events", "0", "calEnd"], d.calEnd],
          ] as [string[], string][])
        : []),
    ],
    translations: [
      [["bn", "dateDisplay"], d.dateBn],
      ...(showEvents
        ? ([
            [["bn", "events", "0", "date"], d.dateBn],
            [["bn", "events", "0", "time"], d.timeBn],
          ] as [string[], string][])
        : []),
    ],
  };
}

export function rsvpDeadlineTargets(d: DerivedRsvpDeadline): DerivedTargets {
  return {
    config: [[["rsvp", "deadline"], d.deadlineEn]],
    translations: [[["bn", "rsvp", "deadline"], d.deadlineBn]],
  };
}

export function isoToLocal(iso: string): string {
  return iso.slice(0, 16);
}

function firstLetter(name: string): string {
  return (
    name
      .trim()
      .match(/\p{Script=Latin}/u)?.[0]
      .toUpperCase() ?? ""
  );
}

function initialsSeparator(templateDefault: string): string {
  const inner = templateDefault
    .trim()
    .replace(/^\p{L}/u, "")
    .replace(/\p{L}$/u, "");
  return inner && !/\p{L}/u.test(inner) ? inner : "&";
}

export function deriveInitials(name1: string, name2: string, templateDefault: string): string {
  const a = firstLetter(name1);
  const b = firstLetter(name2);
  if (!a || !b) return "";
  return `${a}${initialsSeparator(templateDefault)}${b}`;
}

function pascalFirstWord(name: string): string {
  const word = name.trim().split(/\s+/)[0] ?? "";
  const stripped = word
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]/gu, "");
  if (!stripped) return "";
  return stripped.charAt(0).toUpperCase() + stripped.slice(1).toLowerCase();
}

export function deriveHashtag(name1: string, name2: string): string {
  const a = pascalFirstWord(name1);
  const b = pascalFirstWord(name2);
  if (!a || !b) return "";
  return `#${a}And${b}`;
}

const COUNTRIES = new Set([
  "bangladesh",
  "বাংলাদেশ",
  "india",
  "ভারত",
  "pakistan",
  "nepal",
  "sri lanka",
  "singapore",
  "malaysia",
  "uae",
  "united arab emirates",
  "saudi arabia",
  "qatar",
  "usa",
  "united states",
  "uk",
  "united kingdom",
  "canada",
  "australia",
]);

export function deriveCity(address: string): string {
  const segments = address
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length < 2) return "";

  const last = segments.at(-1) ?? "";
  const country = COUNTRIES.has(last.toLowerCase());
  const city = country ? (segments.at(-2) ?? "") : last;

  return city.replace(/\s*[-–—]?\s*[\p{L}]*[\d\u09E6-\u09EF][\p{L}\d\u09E6-\u09EF]*$/u, "").trim();
}
