"use client";
import { getImageProps } from "next/image";
import { motion, type Transition } from "motion/react";
import { mealArtAspect } from "@/lib/today/meal-art";
import styles from "@/components/ui/MealPhoto.module.css";

export default function MealPhoto({ src, className, compact, transition }: {
  src: string | null; className: string; compact: boolean; transition: Transition;
}) {
  const aspect = src ? mealArtAspect(src) : 1;
  const image = src ? getImageProps({
    src, alt: "", width: 1100, height: Math.round(1100 / aspect), sizes: "(max-width: 640px) 90vw, 640px",
  }).props : null;
  const { srcSet, sizes, width, height, decoding, loading } = image ?? {};
  return <motion.span aria-hidden="true" data-meal-photo={src ? "photo" : "art"} className={`${className} ${styles.clip}`}
    layout layoutDependency={compact} initial={false} transition={transition}>
    {image && <motion.img src={image.src} srcSet={srcSet} sizes={sizes} width={width} height={height}
      decoding={decoding} loading={loading} alt="" className={styles.cover}
      style={{ ["--a" as string]: aspect }} layout layoutDependency={compact} transition={transition} />}
  </motion.span>;
}
