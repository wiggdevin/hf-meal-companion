import { notFound } from "next/navigation";
import WellGallery from "@/app/design/WellGallery";
export default function WellDesignPage() { if (process.env.NODE_ENV === "production") notFound(); return <WellGallery />; }
