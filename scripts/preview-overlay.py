"""Preview the RDC indicator without activating AI control or blocking user input."""
import ctypes
import time
from ctypes import wintypes
from windows_mcp.desktop import control_overlay

# The overlay is only a visual preview. No control coordinator is started.
control_overlay.start()
try:
    control_overlay.set_active(True, generation=0)
    print("RDC overlay preview enabled for 25 seconds.")
    time.sleep(25)
finally:
    control_overlay.set_active(False)
    control_overlay.stop()
