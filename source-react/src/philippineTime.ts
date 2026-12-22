const PHILIPPINE_TIME_ZONE = 'Asia/Manila';

const timeFormatter = new Intl.DateTimeFormat('en-PH', {
  timeZone: PHILIPPINE_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
});

const dateFormatter = new Intl.DateTimeFormat('en-PH', {
  timeZone: PHILIPPINE_TIME_ZONE,
  weekday: 'long',
  month: 'long',
  day: 'numeric',
  year: 'numeric',
});

export interface PhilippineClock {
  time: string;
  date: string;
  timeZone: typeof PHILIPPINE_TIME_ZONE;
}

/** Format a date using Philippine Standard Time, independent of device timezone. */
export function formatPhilippineClock(value: Date | string | number = new Date()): PhilippineClock {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError('A valid date is required to format Philippine time.');
  }

  return {
    time: timeFormatter.format(date),
    date: dateFormatter.format(date),
    timeZone: PHILIPPINE_TIME_ZONE,
  };
}
