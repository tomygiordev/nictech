export function isValidImei(value: string): boolean {
  if (!/^\d{15}$/.test(value)) return false;
  const sum = [...value].reduce((total, digit, index) => {
    const doubled = Number(digit) * (index % 2 === 1 ? 2 : 1);
    return total + Math.floor(doubled / 10) + doubled % 10;
  }, 0);
  return sum % 10 === 0;
}

export function validatePurchaseIdentifiers(text: string, quantity: number, mode: "serial" | "imei") {
  const identifiers = text.split(/[\s,;]+/).map((value) => value.trim()).filter(Boolean);
  if (!Number.isSafeInteger(quantity) || quantity <= 0 || identifiers.length !== quantity) {
    return { identifiers, error: "La cantidad de identificadores debe coincidir con la cantidad de unidades." };
  }
  if (identifiers.some((value) => !normalizePurchaseIdentifier(value) || value.length > 200)) {
    return { identifiers, error: "Ingresá identificadores válidos de hasta 200 caracteres." };
  }
  if (new Set(identifiers.map(normalizePurchaseIdentifier)).size !== identifiers.length) {
    return { identifiers, error: "Hay identificadores duplicados." };
  }
  if (mode === "imei" && identifiers.some((value) => !isValidImei(value))) {
    return { identifiers, error: "Cada IMEI debe tener 15 dígitos y un dígito verificador válido." };
  }
  return { identifiers, error: null };
}

export function normalizePurchaseIdentifier(value: string): string {
  return value.replace(/[\s-]+/g, "").toUpperCase();
}
