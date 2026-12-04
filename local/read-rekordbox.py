"""Read the public rekordbox playlist XML format and write normalized JSON."""
import json
import sys
from pathlib import Path
from xml.etree import ElementTree as ET

MAX_BYTES = 256 * 1024 * 1024


def read_export(filename):
    with Path(filename).open('rb') as stream:
        data = stream.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError('The XML file is larger than 256 MiB.')
    # The public format is UTF-8. Do not allow document types or entity declarations.
    markup = data.decode('utf-8-sig')
    if '\x00' in markup or '<!DOCTYPE' in markup or '<!ENTITY' in markup:
        raise ValueError('Use a UTF-8 Rekordbox collection XML export.')
    root = ET.fromstring(markup)
    collection = root.find('COLLECTION')
    if root.tag != 'DJ_PLAYLISTS' or collection is None:
        raise ValueError('Use a Rekordbox collection XML export.')

    tracks = []
    for track in collection.findall('TRACK'):
        tracks.append({
            'attributes': track.attrib,
            'tempo': [node.attrib for node in track.findall('TEMPO')],
            'positionMarks': [node.attrib for node in track.findall('POSITION_MARK')],
        })

    def read_nodes(parent, folders):
        for node in parent.findall('NODE'):
            name = node.get('Name') or 'Untitled'
            if node.get('Type') == '0':
                yield from read_nodes(node, [*folders, name])
            elif node.get('Type') == '1':
                yield {
                    'name': name,
                    'folderPath': folders,
                    'keyType': node.get('KeyType', '0'),
                    'keys': [track.get('Key') for track in node.findall('TRACK')],
                }

    playlists = []
    root_node = root.find('PLAYLISTS/NODE')
    if root_node is not None:
        playlists.extend(read_nodes(root_node, []))
    return {'tracks': tracks, 'playlists': playlists}


if __name__ == '__main__':
    try:
        print(json.dumps(read_export(sys.argv[1]), ensure_ascii=True, separators=(',', ':')))
    except (ET.ParseError, OSError, UnicodeError, ValueError, RecursionError) as error:
        sys.exit(f'Cannot read Rekordbox XML. {error}')
