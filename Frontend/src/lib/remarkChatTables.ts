import type { Root } from 'mdast'
import type { Plugin } from 'unified'

export const remarkChatTables: Plugin<[], Root> = function () {
  return (tree, file) => {
    const markdown = file.toString()

    tree.children = tree.children.map((node) => {
      if (node.type !== 'paragraph') return node

      const start = node.position?.start.offset
      const end = node.position?.end.offset
      if (start === undefined || end === undefined) return node

      // Some model replies put complete pipe-delimited rows on a single line.
      // Restrict recovery to standalone paragraphs so code blocks keep their text.
      const paragraph = markdown.slice(start, end).trim().replace(/^\\(?=\|)/, '')
      if (!paragraph.startsWith('|') || !paragraph.endsWith('|') || /[\r\n]/.test(paragraph)) return node

      const rows = paragraph.split(/(?<=\|)[\t ]+(?=\|)/)
      if (rows.length < 3) return node

      const parsed = this.parse(rows.join('\n')) as Root
      const [table] = parsed.children
      if (parsed.children.length !== 1 || table.type !== 'table') return node

      const columnCount = table.children[0].children.length
      return table.children.length === rows.length - 1 &&
        table.children.every((row) => row.children.length === columnCount)
        ? table
        : node
    })
  }
}
