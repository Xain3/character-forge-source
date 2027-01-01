"""Compatibility entry point for the original Google-only commands."""

import sys

from manual_provider import main

if __name__ == '__main__':
    main(['google', *sys.argv[1:]])
