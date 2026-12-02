#!/usr/bin/env bash
set -euo pipefail

# Remove .bak files from repository and filesystem
git ls-files "*.bak" || true | while IFS= read -r bak_file; do
  if [[ -f "$bak_file" ]]; then
    git rm -f "$bak_file"
    echo "Removed $bak_file"
  fi
done

# Get list of files to commit (modified, added, deleted)
# Modified tracked files:
git diff --name-only | while IFS= read -r file; do
  git add "$file"
  git commit -m "Update $file"
done

# Untracked new files:
git ls-files --others --exclude-standard | while IFS= read -r newfile; do
  # Skip .bak if any leftover
  if [[ "$newfile" == *.bak ]]; then
    continue
  fi
  git add "$newfile"
  git commit -m "Add $newfile"
done

# Deleted files already handled by git rm above; any remaining deletions:
git ls-files --deleted | while IFS= read -r delfile; do
  git commit -m "Delete $delfile"
 done

# Push all commits
git push
