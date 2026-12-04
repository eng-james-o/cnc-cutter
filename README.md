# Hot-wire foam cutters

This repository contains two separate cutter designs. Both remain preliminary engineering designs requiring prototype validation.

| Variant | Architecture and parts | CAD |
| --- | --- | --- |
| Five-axis CNC cutter | [ARCHITECTURE.md](ARCHITECTURE.md), [BOM.csv](BOM.csv) | [cad/](cad/) |
| Two-person manual cutter | [manual-cutter/](manual-cutter/) | [manual-cutter/cad/](manual-cutter/cad/) — preliminary KCL components and assembly |

The manual version uses a PVC H-frame, passive spring tensioning, paired profile guides and a 19 V laptop adapter. It does not share the CNC motion controller or heater power supply. Original CNC material is retained in [docs/original/](docs/original/).

## CNC software

[Hotwire CAM](cam/README.md) generates G-code for configurable three-, four- and five-axis straight-wire cutters. It includes desktop and browser interfaces, wire path playback and section split recommendations. [Firmware interface](firmware/README.md) describes the planned controller integration.
