const round4 = (value: number) => Math.round(value * 10000) / 10000;

export interface ProratedShipping {
  perUnit: number;
  lastUnit: number;
  shares: number[];
  remainder: number;
}

export function calculateCosts(cost: number, extras: number[], price: number) {
  const effective = round4(cost + extras.reduce((sum, value) => sum + value, 0));
  const profit = round4(price - effective);
  return {
    effective,
    markup: effective > 0 ? (profit / effective) * 100 : null,
    margin: price > 0 ? (profit / price) * 100 : null,
  };
}

export function prorateShippingShares(total: number, units: number): ProratedShipping | null {
  if (!Number.isFinite(total) || total < 0 || !Number.isInteger(units) || units <= 0) {
    return null;
  }
  const totalCents = Math.round(total * 100);
  const baseCents = Math.floor(totalCents / units);
  const remainderCents = totalCents - baseCents * units;
  const shares = Array.from({ length: units }, (_, index) =>
    (index === units - 1 ? baseCents + remainderCents : baseCents) / 100,
  );
  return {
    perUnit: baseCents / 100,
    lastUnit: (baseCents + remainderCents) / 100,
    shares,
    remainder: remainderCents / 100,
  };
}

export function prorateShipping(total: number, units: number) {
  return prorateShippingShares(total, units)?.perUnit ?? null;
}

export function ean13CheckDigit(base: string): string {
  if (!/^\d{12}$/.test(base)) throw new Error("El código requiere 12 dígitos.");
  const sum = [...base].reduce(
    (value, digit, index) => value + Number(digit) * (index % 2 ? 3 : 1),
    0,
  );
  return String((10 - (sum % 10)) % 10);
}

export function generateInternalEan(): string {
  const random = new Uint32Array(2);
  crypto.getRandomValues(random);
  const base = `2${random[0] % 10}${String(random[1] % 10000000000).padStart(10, "0")}`;
  return base + ean13CheckDigit(base);
}
