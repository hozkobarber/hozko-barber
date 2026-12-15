import { pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

// Jedna rezervácia = jeden riadok. Unikátny index (date, time) zaručuje,
// že ten istý termín sa nedá rezervovať dvakrát – ani pri súčasnom odoslaní.
export const bookings = pgTable(
  "bookings",
  {
    id: serial().primaryKey(),
    date: text().notNull(), // YYYY-MM-DD
    time: text().notNull(), // HH:MM
    service: text().notNull(),
    name: text().notNull(),
    email: text().notNull(),
    phone: text().notNull(),
    ig: text().notNull().default(""),
    people: text().notNull(),
    note: text().notNull().default(""),
    releaseToken: text("release_token").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("bookings_date_time_unique").on(t.date, t.time)]
);
