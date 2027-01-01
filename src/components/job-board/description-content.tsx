import type { DescriptionBlock } from "@/lib/job-description";

/** A description never changes on the page, so each block's position is its key. */
export function DescriptionContent({ blocks }: { blocks: readonly DescriptionBlock[] }) {
  return blocks.map((block, index) => {
    switch (block.type) {
      case "list":
        return (
          <ul className="description-list" key={index}>
            {block.items.map((item, itemIndex) => <li key={itemIndex}>{item}</li>)}
          </ul>
        );
      case "heading":
        return <h3 className="description-heading" key={index}>{block.text}</h3>;
      case "paragraph":
        return <p key={index}>{block.text}</p>;
    }
  });
}
