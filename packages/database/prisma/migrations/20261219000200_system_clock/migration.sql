-- The system clock for demos (lib/clock). One row; until it exists the clock is real time.
CREATE TABLE IF NOT EXISTS "SystemClock" (
    "id" TEXT NOT NULL DEFAULT 'main',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "offsetMs" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" TEXT,
    CONSTRAINT "SystemClock_pkey" PRIMARY KEY ("id")
);
