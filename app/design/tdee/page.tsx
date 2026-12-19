import { notFound } from "next/navigation";
import TdeeGallery from "@/app/design/TdeeGallery";
export default function TdeeDesignPage() { if (process.env.NODE_ENV === "production") notFound(); return <TdeeGallery />; }
