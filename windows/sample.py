"""Build an inert package to exercise the Windows file argument."""
import io
import sys
import tarfile

with tarfile.open(sys.argv[1], "w:gz") as package:
    for kind, data in [("asset", b"// example"), ("pathname", b"Assets/Example.cs")]:
        item = tarfile.TarInfo("a" * 32 + "/" + kind)
        item.size = len(data)
        package.addfile(item, io.BytesIO(data))
