import Icon from './Icon.jsx';

const art = {
  present: ['checkCircle', 'Present'],
  late: ['clock', 'Late'],
  absent: ['close', 'Absent'],
  excused: ['flag', 'Excused'],
  in: ['login', 'IN'],
  out: ['logout', 'OUT'],
};

// Status is always an icon plus a word, so it never depends on colour alone.
export default function Status({ value, emptyLabel = 'Not yet' }) {
  const key = String(value || '').toLowerCase();
  const [icon, label] = art[key] || ['minus', emptyLabel];
  return (
    <span className={`status tac-status status-${art[key] ? key : 'none'}`}>
      <Icon name={icon} size={16} weight={art[key] ? 'fill' : 'regular'} />
      {art[key] ? label : emptyLabel}
    </span>
  );
}
