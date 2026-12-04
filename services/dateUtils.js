const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Converts a user-entered date (e.g. "2026-01-31") or an existing timestamp
 * into epoch milliseconds. Date-only values are treated as local midnight so
 * they display on the day the user picked. Returns null for empty or invalid
 * input.
 */
export const parseDateInput = (value) => {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;

  const text = String(value).trim();
  if (!text) return null;

  const match = DATE_ONLY.exec(text);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(year, month - 1, day);
    if (
      date.getFullYear() !== year ||
      date.getMonth() !== month - 1 ||
      date.getDate() !== day
    ) {
      return null;
    }
    return date.getTime();
  }

  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed.getTime();
};

/**
 * Formats a timestamp (or date input) as YYYY-MM-DD for form fields.
 * Returns an empty string for empty or invalid input.
 */
export const formatDateInput = (value) => {
  const timestamp = parseDateInput(value);
  if (timestamp === null) return '';
  const date = new Date(timestamp);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
};

export const todayDateInput = () => formatDateInput(Date.now());
