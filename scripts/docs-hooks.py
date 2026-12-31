"""Run by MkDocs while it builds the docs site (hooks in mkdocs.yml).

GitHub Pages lets a browser keep a file for ten minutes, so just after a change
a new page could be shown with the old styles. Each of the site's own styles
and scripts gets an address that changes with its contents.
"""
import hashlib
import os

from mkdocs.exceptions import PluginError


def versioned(address, docs_dir):
    with open(os.path.join(docs_dir, address), 'rb') as f:
        return address + '?v=' + hashlib.sha256(f.read()).hexdigest()[:8]


def on_config(config):
    for key in ('extra_css', 'extra_javascript'):
        config[key] = [versioned(address, config['docs_dir']) for address in config[key]]
    return config


def on_post_build(config):
    with open(os.path.join(config['site_dir'], 'index.html'), encoding='utf-8') as f:
        page = f.read()
    for address in config['extra_css'] + config['extra_javascript']:
        if '"' + address + '"' not in page:
            raise PluginError('The home page does not load ' + address)
