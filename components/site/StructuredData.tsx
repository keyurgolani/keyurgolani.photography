import { scriptText } from '@/lib/site/structuredData';

/** What the page tells search engines (lib/site/structuredData.ts): read by them, never run, seen or heard. */
export default function StructuredData({ data }: { data: object | null }) {
  return data && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: scriptText(data) }} />;
}
