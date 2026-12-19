import { notFound } from "next/navigation";
import DesignGallery from "@/app/design/DesignGallery";
export default function DesignPage() { if (process.env.NODE_ENV === "production") notFound(); return <DesignGallery />; }
