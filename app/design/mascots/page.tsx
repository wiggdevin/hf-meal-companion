import { notFound } from "next/navigation";
import MascotGallery from "@/app/design/MascotGallery";
export default function MascotsDesignPage() { if (process.env.NODE_ENV === "production") notFound(); return <MascotGallery />; }
