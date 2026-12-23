// Versioned planning rate. One billing unit is 1,000,000 micros.
export const meetingRate = {
  version: "cny-720-v1",
  fenPerUnit: 720,
  microsPerUnit: 1_000_000,
};

export function capMicros(fen, rate) {
  return Number((BigInt(fen) * BigInt(rate.microsPerUnit)) / BigInt(rate.fenPerUnit));
}
export function yuan(micros, rate) {
  const value = BigInt(micros) * BigInt(rate.fenPerUnit);
  const fraction = (value % 100000000n)
    .toString()
    .padStart(8, "0")
    .replace(/0+$/, "")
    .padEnd(2, "0");
  return "¥" + (value / 100000000n).toString() + "." + fraction;
}
