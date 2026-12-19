import { notFound } from "next/navigation";
import AwardsGallery from "@/app/design/AwardsGallery";
export default function AwardsDesignPage() { if (process.env.NODE_ENV === "production") notFound(); return <AwardsGallery />; }
