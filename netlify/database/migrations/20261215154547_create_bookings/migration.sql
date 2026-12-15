CREATE TABLE "bookings" (
	"id" serial PRIMARY KEY,
	"date" text NOT NULL,
	"time" text NOT NULL,
	"service" text NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"phone" text NOT NULL,
	"ig" text DEFAULT '' NOT NULL,
	"people" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"release_token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "bookings_date_time_unique" ON "bookings" ("date","time");