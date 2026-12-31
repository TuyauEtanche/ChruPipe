/** Clearing every recent search asks first; removing one stays a single tap */
export function confirmClearSearches(clear: () => void) {
  if (confirm('Clear all recent searches?')) clear()
}
