import { notFound } from "next/navigation";
import TasteChipsGallery from "@/app/design/TasteChipsGallery";
export default function TasteChipsDesignPage() { if (process.env.NODE_ENV === "production") notFound(); return <TasteChipsGallery />; }
