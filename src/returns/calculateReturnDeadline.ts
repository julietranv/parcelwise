export function calculateReturnDeadline(
  startAt: Date,
  windowDays: number,
  timeZone: string,
): Date {
  const startInstant = Temporal.Instant.fromEpochMilliseconds(
    startAt.getTime(),
  );
  const startZoned = startInstant.toZonedDateTimeISO(timeZone);

  const deadlineZoned = startZoned
    .add({ days: windowDays })
    .with({ hour: 23, minute: 59, second: 0, millisecond: 0 });

  return new Date(deadlineZoned.toInstant().epochMilliseconds);
}
