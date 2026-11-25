#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
python3 run_demo.py "${1:-8000}"
