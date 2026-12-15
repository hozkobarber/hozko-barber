import type { Config, Context } from "@netlify/functions";
import { randomUUID } from "node:crypto";
import { and, eq, gte, lte, gt } from "drizzle-orm";
import { db } from "../../db/index.js";
import { bookings } from "../../db/schema.js";

// Musí sa zhodovať s ponukou v public/index.html
const SLOTS = ["15:00", "15:30", "16:00", "16:30", "17:00", "17:30", "18:00", "18:30", "19:00", "19:30"];
const SERVICES = ["Strih", "Strih s nožnicami"];
const PEOPLE = ["1 osoba", "2 osoby", "3 osoby"];
const DAYS_AHEAD = 14;
const TIME_ZONE = "Europe/Bratislava";
// Do koľkých minút môže prehliadač uvoľniť termín, ak sa nepodarilo odoslať e-mail
const RELEASE_WINDOW_MINUTES = 30;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function nowInShop() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}` };
}

function addDays(iso: string, days: number) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function bookableRange() {
  const now = nowInShop();
  return { today: now.date, nowTime: now.time, last: addDays(now.date, DAYS_AHEAD - 1) };
}

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

function str(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

async function listBooked() {
  const { today, last } = bookableRange();
  const rows = await db
    .select({ date: bookings.date, time: bookings.time })
    .from(bookings)
    .where(and(gte(bookings.date, today), lte(bookings.date, last)));

  // Len dátum a čas – žiadne osobné údaje zákazníkov sa von neposielajú
  const booked: Record<string, string[]> = {};
  for (const row of rows) {
    (booked[row.date] ??= []).push(row.time);
  }
  return json({ booked });
}

async function createBooking(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "invalid_request", message: "Neplatná požiadavka." }, 400);
  }

  const date = str(body.date, 10);
  const time = str(body.time, 5);
  const service = str(body.service, 60);
  const name = str(body.name, 120);
  const email = str(body.email, 200);
  const phone = str(body.phone, 40);
  const ig = str(body.ig, 80);
  const people = str(body.people, 20);
  const note = str(body.note, 1000);

  if (!name || !email || !phone) {
    return json({ error: "invalid_request", message: "Vyplň meno, e-mail a telefónne číslo." }, 400);
  }
  if (!EMAIL_RE.test(email)) {
    return json({ error: "invalid_request", message: "E-mailová adresa nie je v správnom tvare." }, 400);
  }
  if (!SERVICES.includes(service) || !PEOPLE.includes(people)) {
    return json({ error: "invalid_request", message: "Vyber si službu a počet ľudí z ponuky." }, 400);
  }

  const { today, nowTime, last } = bookableRange();
  if (!DATE_RE.test(date) || !SLOTS.includes(time) || date < today || date > last) {
    return json({ error: "invalid_slot", message: "Vybraný termín nie je v ponuke." }, 400);
  }
  if (date === today && time <= nowTime) {
    return json({ error: "slot_past", message: "Tento čas už dnes uplynul. Vyber si iný termín." }, 409);
  }

  const releaseToken = randomUUID();

  // Atómové uzamknutie termínu: ak už (date, time) existuje, nevloží sa nič
  const inserted = await db
    .insert(bookings)
    .values({ date, time, service, name, email, phone, ig, people, note, releaseToken })
    .onConflictDoNothing({ target: [bookings.date, bookings.time] })
    .returning({ id: bookings.id });

  if (inserted.length === 0) {
    return json(
      { error: "slot_taken", message: "Tento termín si práve rezervoval niekto iný. Vyber si prosím iný čas." },
      409
    );
  }

  return json({ id: inserted[0].id, releaseToken }, 201);
}

// Uvoľní termín, ak prehliadaču zlyhalo odoslanie e-mailu cez Formspree
async function releaseBooking(req: Request, idParam: string | undefined) {
  const id = Number(idParam);
  let token = "";
  try {
    token = str((await req.json()).releaseToken, 64);
  } catch {
    // bez tokenu nič nemažeme
  }
  if (!Number.isInteger(id) || id <= 0 || !token) {
    return json({ error: "invalid_request" }, 400);
  }

  const cutoff = new Date(Date.now() - RELEASE_WINDOW_MINUTES * 60 * 1000);
  const deleted = await db
    .delete(bookings)
    .where(and(eq(bookings.id, id), eq(bookings.releaseToken, token), gt(bookings.createdAt, cutoff)))
    .returning({ id: bookings.id });

  return json({ released: deleted.length > 0 });
}

export default async (req: Request, context: Context) => {
  try {
    const isRelease = new URL(req.url).pathname.endsWith("/release");

    if (isRelease) {
      if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
      return await releaseBooking(req, context.params.id);
    }
    if (req.method === "GET") return await listBooked();
    if (req.method === "POST") return await createBooking(req);
    return json({ error: "method_not_allowed" }, 405);
  } catch (err) {
    console.error("Booking API error", err);
    return json({ error: "server_error", message: "Na serveri nastala chyba. Skús to prosím o chvíľu znova." }, 500);
  }
};

export const config: Config = {
  path: ["/api/bookings", "/api/bookings/:id/release"],
};
