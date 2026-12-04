# Controller firmware

This directory is reserved for the controller implementation. The CAM app currently exports files and has no serial transport. The initial hardware candidate is the Arduino Mega 2560 with a RAMPS 1.4 shield, described in the [cutter architecture](../ARCHITECTURE.md).

## Interface for future targets

- Interpret the controller's configured channels as linear millimetres or rotary degrees. Keep pin assignments, step calibration, motor directions and physical limits in a machine-specific firmware configuration.
- Accept `G21`, `G90`, `G54`, `G93` and `G94`. Each motion uses an explicit inverse-time feed and must coordinate all configured channels. Test rounding, small segments, acceleration limits and mixed linear and rotary moves.
- Define the heater command range and implement `M5` as heater off. Validate any support for `M3 S…`, `G4 P…`, and `M2` against the target. Heating must default off after reset and when the controller enters a fault state. The physical emergency stop and heater power removal are hardware responsibilities.
- Define homing, limit behavior, abort behavior, serial acknowledgments and status reporting before adding host streaming. Stop the program on parse or execution errors and report which block failed.
- Verify first with a controller parser and heater disabled, then with a cold motion dry run using the machine profile. Record the firmware build and coordinate configuration used to qualify a controller.

The [CAM postprocessor](../cam/planner.js) and [planner tests](../cam/planner.test.js) provide representative programs for the future firmware test suite.
