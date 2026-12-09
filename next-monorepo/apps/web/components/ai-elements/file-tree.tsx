"use client"

// File tree from AI Elements, rebuilt on this project's Collapsible and
// semantic colors. Build the nodes with buildFileTree from a flat list of
// workspace paths.

import * as React from "react"
import {
  ChevronRightIcon,
  FileCodeIcon,
  FileIcon,
  FileImageIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FolderIcon,
  FolderOpenIcon,
  type LucideIcon,
} from "lucide-react"
import { cn } from "@workspace/ui/lib/utils"

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@workspace/ui/components/collapsible"

export type FileTreeNode = {
  name: string
  path: string
  type: "file" | "dir"
  size?: number
  modified?: number
  children: FileTreeNode[]
}

export function buildFileTree(
  entries: { path: string; type?: "file" | "dir"; size?: number; modified?: number }[]
): FileTreeNode[] {
  const root: FileTreeNode = { name: "", path: "", type: "dir", children: [] }
  const dirs = new Map<string, FileTreeNode>([["", root]])

  const dir = (path: string): FileTreeNode => {
    const existing = dirs.get(path)
    if (existing) return existing
    const slash = path.lastIndexOf("/")
    const parent = dir(slash === -1 ? "" : path.slice(0, slash))
    const node: FileTreeNode = {
      name: path.slice(slash + 1),
      path,
      type: "dir",
      children: [],
    }
    parent.children.push(node)
    dirs.set(path, node)
    return node
  }

  for (const entry of entries) {
    if (entry.type === "dir") {
      const node = dir(entry.path)
      node.modified = entry.modified
      continue
    }
    const slash = entry.path.lastIndexOf("/")
    const parent = dir(slash === -1 ? "" : entry.path.slice(0, slash))
    parent.children.push({
      name: entry.path.slice(slash + 1),
      path: entry.path,
      type: "file",
      size: entry.size,
      modified: entry.modified,
      children: [],
    })
  }

  const sort = (nodes: FileTreeNode[]) => {
    nodes.sort((a, b) =>
      a.type === b.type ? a.name.localeCompare(b.name) : a.type === "dir" ? -1 : 1
    )
    nodes.forEach((n) => sort(n.children))
  }
  sort(root.children)
  return root.children
}

const CODE = /\.(py|ts|tsx|js|jsx|mjs|css|html?|json|ya?ml|toml|sh|sql|go|rs|rb|java|c|cpp|h)$/i
const TEXT = /\.(md|mdx|txt|rst)$/i
const SHEET = /\.(csv|tsv|xlsx?)$/i
const IMAGE = /\.(png|jpe?g|gif|svg|webp)$/i

export function fileIcon(name: string): LucideIcon {
  if (SHEET.test(name)) return FileSpreadsheetIcon
  if (IMAGE.test(name)) return FileImageIcon
  if (TEXT.test(name)) return FileTextIcon
  if (CODE.test(name)) return FileCodeIcon
  return FileIcon
}

type FileTreeContextValue = {
  expanded: Set<string>
  toggle: (path: string, open: boolean) => void
  selectedPath?: string
  onSelect?: (path: string) => void
  highlighted?: Set<string>
}

const FileTreeContext = React.createContext<FileTreeContextValue>({
  expanded: new Set(),
  toggle: () => {},
})

const rowClass =
  "group/row flex h-7 w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md pr-2 text-left text-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 data-[selected=true]:bg-muted data-[selected=true]:font-medium data-[selected=true]:text-foreground"

function indent(depth: number) {
  return { paddingLeft: `calc(${depth} * 0.875rem + 0.375rem)` }
}

function FileTreeItem({ node, depth }: { node: FileTreeNode; depth: number }) {
  const { expanded, toggle, selectedPath, onSelect, highlighted } =
    React.useContext(FileTreeContext)

  if (node.type === "file") {
    const Icon = fileIcon(node.name)
    const fresh = highlighted?.has(node.path)
    return (
      <button
        type="button"
        role="treeitem"
        aria-selected={selectedPath === node.path}
        data-selected={selectedPath === node.path}
        className={rowClass}
        style={indent(depth)}
        onClick={() => onSelect?.(node.path)}
      >
        <span className="size-3.5 shrink-0" />
        <Icon className="size-4 shrink-0" />
        <span className="truncate">{node.name}</span>
        {fresh && (
          <span
            className="ml-auto size-1.5 shrink-0 rounded-full bg-primary"
            aria-label="Changed in this turn"
          />
        )}
      </button>
    )
  }

  const open = expanded.has(node.path)
  return (
    <Collapsible open={open} onOpenChange={(next) => toggle(node.path, next)}>
      <CollapsibleTrigger
        role="treeitem"
        aria-expanded={open}
        className={rowClass}
        style={indent(depth)}
      >
        <ChevronRightIcon
          className={cn(
            "size-3.5 shrink-0 transition-transform",
            open && "rotate-90"
          )}
        />
        {open ? (
          <FolderOpenIcon className="size-4 shrink-0" />
        ) : (
          <FolderIcon className="size-4 shrink-0" />
        )}
        <span className="truncate">{node.name}</span>
        {!open && node.children.length > 0 && (
          <span className="ml-auto text-xs text-muted-foreground/60 tabular-nums">
            {node.children.length}
          </span>
        )}
      </CollapsibleTrigger>
      <CollapsibleContent role="group">
        {node.children.map((child) => (
          <FileTreeItem key={child.path} node={child} depth={depth + 1} />
        ))}
      </CollapsibleContent>
    </Collapsible>
  )
}

export function FileTree({
  nodes,
  expanded,
  onExpandedChange,
  selectedPath,
  onSelect,
  highlighted,
  className,
  ...props
}: Omit<React.ComponentProps<"div">, "onSelect"> & {
  nodes: FileTreeNode[]
  expanded: Set<string>
  onExpandedChange: (expanded: Set<string>) => void
  selectedPath?: string
  onSelect?: (path: string) => void
  highlighted?: Set<string>
}) {
  const value = React.useMemo<FileTreeContextValue>(
    () => ({
      expanded,
      toggle: (path, open) => {
        const next = new Set(expanded)
        if (open) next.add(path)
        else next.delete(path)
        onExpandedChange(next)
      },
      selectedPath,
      onSelect,
      highlighted,
    }),
    [expanded, onExpandedChange, selectedPath, onSelect, highlighted]
  )
  return (
    <FileTreeContext.Provider value={value}>
      <div
        role="tree"
        data-slot="file-tree"
        className={cn("flex flex-col gap-px", className)}
        {...props}
      >
        {nodes.map((node) => (
          <FileTreeItem key={node.path} node={node} depth={0} />
        ))}
      </div>
    </FileTreeContext.Provider>
  )
}
