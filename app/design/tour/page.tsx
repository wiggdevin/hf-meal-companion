import { notFound } from "next/navigation";
import TourGallery from "@/app/design/TourGallery";
export default function TourDesignPage() { if (process.env.NODE_ENV === "production") notFound(); return <TourGallery />; }
