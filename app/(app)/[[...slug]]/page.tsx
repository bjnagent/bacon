import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { GUESSED, isAppPath, pageTitle } from "@/lib/client/routes";

function pathOf(slug: string[] | undefined) {
  return "/" + (slug ?? []).map(encodeURIComponent).join("/");
}

export async function generateMetadata({ params }: { params: Promise<{ slug?: string[] }> }): Promise<Metadata> {
  const { slug } = await params;
  return { title: pageTitle(pathOf(slug)) };
}

// Every app URL resolves here; the shell in the layout renders the screen.
export default async function AppPage({ params }: { params: Promise<{ slug?: string[] }> }) {
  const { slug } = await params;
  const path = pathOf(slug);
  if (GUESSED[path]) redirect(GUESSED[path]);
  if (!isAppPath(path)) notFound();
  return null;
}
