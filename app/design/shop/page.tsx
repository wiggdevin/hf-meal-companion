import { notFound } from "next/navigation";
import ShopGallery from "@/app/design/ShopGallery";
export default function ShopDesignPage() { if (process.env.NODE_ENV === "production") notFound(); return <ShopGallery />; }
