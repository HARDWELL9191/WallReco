#!/usr/bin/env bash
# Nothing personal goes out: fails on an email address or somebody's home folder, in a file or a commit.
set -u
mail='[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.(com|net|org|edu|io|dev|me|eu|si|de|at|it|hr|uk|fr)\b'
home='(/home/|/Users/|[A-Za-z]:\\+Users\\+)(?!(me|runner|runneradmin|Public)\b)[A-Za-z0-9._-]+'
files=$(git grep -nIP "$mail|$home" -- ':!*.lock' ':!package-lock.json' ':!tools/no_personal.sh' | cut -c1-160)
people=$(git log --format='%h %ae%n%h %ce%n%h %B' | grep -P "$mail" | grep -vP '^\w+ (noreply@anthropic\.com|noreply@github\.com|\S+@users\.noreply\.github\.com)$')
if [ -n "$files$people" ]; then
  echo "::error::Something personal is in here:"
  printf '%s\n' "$files" "$people"
  exit 1
fi
echo "Nothing personal in the files or the commits."
