export const deliveryHours = Array.from({ length: 15 }, (_, index) => {
  const hour = index + 6;
  return {
    value: `${String(hour).padStart(2, "0")}:00`,
    label: `${hour % 12 || 12}:00 ${hour < 12 ? "a. m." : "p. m."}`,
  };
});
