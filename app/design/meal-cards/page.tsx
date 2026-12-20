import { notFound } from "next/navigation";
import MealCardsGallery from "@/app/design/MealCardsGallery";
export default function MealCardsDesignPage() { if (process.env.NODE_ENV === "production") notFound(); return <MealCardsGallery />; }
