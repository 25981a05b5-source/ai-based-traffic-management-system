# AutoPilot emergency vehicle classifier

The trained component is a pair of linear softmax classifiers in [responders.npz](responders.npz). Both use 1,280-value features from a frozen MobileNetV2 encoder. A separate pretrained YOLOv8n detector proposes vehicle boxes. Neither pretrained backbone was fine-tuned. The classes are ordinary vehicles, ambulances, fire engines and police vehicles.

- **Vehicle head:** scores the whole vehicle and its roof strip together (2,560 values). The roof strip is the top 42% of the crop, where a siren light bar and roof sign sit.
- **Roof head:** scores the roof strip alone. If it gives the three services less than 50% in total, the vehicle is treated as ordinary.

The roof head learned from vehicle labels, not from marked light bars. It responds to the overall look of the roof. We also tried a direct rule for red or blue colour on the roof. It was not useful, because 66% of ordinary examples had such colours against 77% of ambulances. The model works on single images once per second, so it cannot detect flashing. It has no audio input.

A separate rule, `siren()` in `backend/vision/model.py`, looks for warning lights that are **lit**: bright red or amber on at least 5% of the roof strip, with a burnt-out orange or yellow centre. When it fires, the roof check is skipped and a match needs only a 30% chance of being any emergency service, still in three samples in a row. The reported service is the best one over those samples. The limits were chosen on one fire service clip, a longer clip of the same vehicle, two goods truck clips, a road clip and 3,431 ordinary vehicle crops, none of which passed the lights rule. It has not been tested at night, and it does not look for blue lights.

## Data and preparation

- [Indian Emergency Vehicles Dataset, Ganesh Mohane](https://www.kaggle.com/datasets/ganeshmohane/indian-emergency-vehicles-dataset) supplies Indian examples including ordinary two-wheelers, auto-rickshaws, cars and buses, plus all three emergency services. This collection also contains international liveries. It is not a verified sample of traffic in Visakhapatnam.
- [Cars Detection, Abdallah Wagih](https://www.kaggle.com/datasets/abdallahwagih/cars-detection) supplements the data with ordinary vehicles and ambulances. Each example uses the largest annotated vehicle in a scene with a small image margin.

| Source and split | Ordinary | Ambulance | Fire engine | Police | Total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Indian dataset, training | 61 | 170 | 51 | 72 | 354 |
| Cars Detection, training | 372 | 59 | 0 | 0 | 431 |
| Combined training | 433 | 229 | 51 | 72 | 785 |
| Combined validation | 112 | 76 | 11 | 5 | 204 |
| Combined test | 65 | 40 | 16 | 17 | 138 |

Two sources were added to reduce wrong alerts and missed ambulances:

- **Ordinary moving traffic:** vehicle crops from local recordings of a Hyderabad street and the Norman Niles Roundabout in Barbados. White vans, pickups, a red trailer and autos with posters had scored highly as emergency vehicles. We keep up to three crops per tracked vehicle. Training uses two camera positions and the first half of the Hyderabad clip. Other camera positions are held out.
- **Delhi goods trucks:** 132 crops from one Delhi road clip. Trucks with painted boards above the cab had been mistaken for ambulances. All crops are used for training and counted twice.
- **Ambulance photos:** 11 ambulances from eight photos supplied for this project. Before they were added to training, a trial model without them recognised all 11. The previous model recognised 9.

None of these images are included in the repository.

The Indian archive has many partial images. [The preprocessing code](../backend/vision/tiles.py) groups tiles by filename, label and dimensions, checks for reflected copies, and reassembles sets of four by matching border colors. Training tiles can be independently flipped. The algorithm cannot guarantee every reconstruction is correct. We omit incomplete groups, missing labels and mixtures of emergency and other labels. Scenes with several ordinary categories provide negative examples.

Indian examples are cut to the main detected vehicle, matching what the live tracker sees. Flipped training images are turned upright first, so the roof is at the top.

[Training](../backend/vision/train.py) prioritizes the test split, followed by validation and then training. It excludes later copies of the same named family and service and filters near-duplicates with a 64-bit difference hash covering four reflections. This reduces leakage but cannot prove that every vehicle or scene is distinct. The counts are processed examples before added flips. We reviewed examples and earlier results while developing the pipeline, so the test set should be treated as a development benchmark. Independent local video validation is still needed.

The head uses class-weighted cross entropy, Adam and validation loss for checkpoint selection. Cutoffs are chosen on validation data to limit ordinary false alerts for each service. At most 0.3% of single ordinary validation samples may alert for each service. Each service also has a fixed minimum score, which set the final cutoffs: 0.90 for ambulances, 0.70 for fire engines and 0.70 for police. Only five validation images contain police vehicles. Thresholds and results are sensitive to this small sample.

## Results

The [classifier metrics](metrics.json) cover 138 test inputs. Taking the highest score alone gave 121 correct classifications (87.7%). Applying the alert cutoffs gave 119 (86.2%), down from 123 (89.1%) with the previous model. The stricter cutoffs trade some missed emergency vehicles for fewer wrong alerts. Neither score measures full camera performance.

[The complete pipeline check](pipeline.json) uses YOLO, classification and repeated-frame confirmation. Each test image is repeated three times, because an alert needs three matching samples. An emergency example counts as correct only when the expected service alerts without another service alert. A negative is correct when no emergency alert fires, even if no vehicle is found.

| Indian dataset test inputs | Previous model | Current model |
| --- | ---: | ---: |
| Ordinary traffic, no alert | 11 of 12 | 11 of 12 |
| Ambulances | 25 of 31 | 24 of 31 |
| Fire engines | 11 of 16 | 11 of 16 |
| Police vehicles | 10 of 17 | 9 of 17 |

On the additional Cars Detection test set, 51 of 53 ordinary examples had no alert, and 7 of 9 ambulance examples triggered the correct alert. The previous model scored 50 and 9. Combining both datasets gives three false alerts among 65 ordinary inputs, one fewer than before.

A second Delhi clip of 26 seconds was not used for training. The previous model raised four false ambulance alerts on it, and this one raises none at five different sampling offsets. We compared settings on that clip, so it is not an independent test. In a US video of a paramedic truck, this model alerts at 61 seconds and the previous one at 48.

The previous model was also run on seven clips of ordinary moving traffic. Two of the clips and half of a third supplied training crops. False alerts fell from three to one. The remaining one is a parked red trailer seen as a fire engine in a held-out clip. No recording of a moving ambulance in real traffic was available, so detection on the road is still unmeasured.

 Repeated stills cannot establish reliability under motion, occlusion, rain, darkness, crowding or camera shake. The selected local photo demo uses successful examples. Vehicle appearance alone cannot verify an active emergency. Use this system only in simulation.

## Reproduce the model

Put ordinary-traffic crops in `traffic-crops` with `python -m backend.vision.traffic VIDEO... --data $data`, and single-vehicle ambulance photos as PNG files in `ambulance-photos`. The train and test split in `traffic_split` depends on the recording names, so edit it for new footage. Without these folders, training runs on the two public datasets only and gives a different model.

Download both archives from the links above without extracting them. Use the filenames `indian-full.zip` and `cars-labelled.zip` respectively in the same folder. Training uses Python 3.10 and [requirements.txt](../backend/requirements.txt). The launcher creates the environment used here. Stop the server before replacing weights and restart after training.

```powershell
$python = "$env:LOCALAPPDATA\FlowPilotLab\runtime\Scripts\python.exe"
$data = "$env:LOCALAPPDATA\FlowPilotLab"
& $python -m backend.vision.train --data $data
& $python -m backend.vision.export
& $python -m backend.vision.evaluate --data $data
```

Features are cached under the data folder. Use a new cache folder if changing the encoder or augmentation. The optional `--previews` flag on evaluation writes example candidates to the local data folder. No dataset photos are included in this repository.

## Pretrained weights and attribution

- [MobileNetV2-7 from the ONNX Model Zoo](https://github.com/onnx/models/tree/main/validated/vision/classification/mobilenet) has SHA-256 `c1c513582d56afceff8516c73804e484c81c6a830712ab6d682253f4a3cd042f`.
- [YOLOv8n ONNX export](https://huggingface.co/undeadrewrite/tessera-models/blob/main/yolov8n.onnx) has SHA-256 `b0ada942ffcbc3be0efac651d60fc15ed7cb9ec56554525fccc3b95aa906460c`. See the [Ultralytics source and licensing terms](https://github.com/ultralytics/ultralytics).
- The local trained head has SHA-256 `e0e6847c4b6f664b4b6cbbc4165b4e508ba971b3483368bee432194af619f83f`.

Review model redistribution terms and image rights before public release. Dataset metadata alone does not establish rights over every underlying photo.

