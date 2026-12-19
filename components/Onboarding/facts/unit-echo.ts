import { cmToFtIn } from "@/lib/units/height";
import { kgToLb } from "@/lib/health/units";

export const heightImperial = (heightCm: number): string => { const { ft, in: inches } = cmToFtIn(heightCm); return `${ft}′${inches}″`; };
export const weightImperial = (weightKg: number): string => `${Math.round(kgToLb(weightKg))} lb`;
export const ageFromBirthYear = (birthYear: number, today = new Date()): number => today.getUTCFullYear() - birthYear;
export const birthYearFromAge = (age: number, today = new Date()): number => today.getUTCFullYear() - age;
