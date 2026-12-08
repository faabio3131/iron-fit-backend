import { BadRequestException } from '@nestjs/common';

// A reservation belongs to a civil date, not to the time of an HTTP request.
// The calendar clients use YYYY-MM-DD or a UTC ISO representation of that day.
// Never reinterpret a non-UTC offset as a different calendar occurrence.
export function bookingCivilDay(value: string): { start: Date; end: Date } {
  if (typeof value !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|\+00:00))?$/.test(value)) {
    throw new BadRequestException('Data de agendamento inválida; informe AAAA-MM-DD ou data ISO UTC');
  }
  const day = value.slice(0, 10);
  const start = new Date(day + 'T00:00:00.000Z');
  if (!Number.isFinite(start.getTime()) || start.toISOString().slice(0, 10) !== day) {
    throw new BadRequestException('Data de agendamento inválida');
  }
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  return { start, end };
}

/**
 * StudentSchedule.date represents a civil day encoded at UTC midnight, not
 * an instant at local midnight. Derive the day label in the gym's IANA
 * timezone, then use the same interval as bookingCivilDay.
 */
export function gymBookingCivilDay(instant: Date, timeZone: string): { start: Date; end: Date } {
  if (typeof timeZone !== 'string' || !timeZone.trim()) {
    throw new BadRequestException('Fuso horário da academia inválido; procure a recepção');
  }
  let day: string;
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone, calendar: 'gregory', numberingSystem: 'latn',
      year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(instant);
    const part = (type: string) => parts.find(p => p.type === type)?.value;
    day = [part('year'), part('month'), part('day')].join('-');
  } catch {
    // No silent UTC/server timezone fallback: that could admit another day.
    throw new BadRequestException('Fuso horário da academia inválido; procure a recepção');
  }
  return bookingCivilDay(day);
}
