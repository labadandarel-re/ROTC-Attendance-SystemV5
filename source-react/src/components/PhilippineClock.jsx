import { useEffect, useState } from 'react';
import Icon from './Icon.jsx';
import { formatPhilippineClock } from '../philippineTime.ts';

export default function PhilippineClock() {
  const [now, setNow] = useState(() => new Date());
  const clock = formatPhilippineClock(now);

  useEffect(() => {
    // Align updates to the next whole second so the display does not drift.
    let timeoutId;
    let active = true;

    const tick = () => {
      if (!active) return;
      setNow(new Date());
      timeoutId = window.setTimeout(tick, 1000 - (Date.now() % 1000) + 15);
    };

    timeoutId = window.setTimeout(tick, 1000 - (Date.now() % 1000) + 15);
    return () => {
      active = false;
      window.clearTimeout(timeoutId);
    };
  }, []);

  return (
    <section className="dashboard-clock" data-philippine-clock aria-label="Live Philippine date and time">
      <div className="dashboard-clock-primary">
        <span className="dashboard-clock-kicker">
          <span className="dashboard-clock-live-dot" aria-hidden="true" />
          Philippine Standard Time
        </span>
        <time className="dashboard-clock-time mono" dateTime={now.toISOString()}>
          {clock.time}
        </time>
      </div>
      <div className="dashboard-clock-date-block">
        <span className="dashboard-clock-date">
          <Icon name="calendar" size={15} />
          {clock.date}
        </span>
        <span className="dashboard-clock-zone">UTC+08:00 · Asia/Manila</span>
      </div>
    </section>
  );
}
