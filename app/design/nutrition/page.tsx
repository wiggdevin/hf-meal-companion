import { notFound } from "next/navigation";
import NutritionGallery from "@/app/design/NutritionGallery";
export default function NutritionDesignPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <NutritionGallery />;
}
