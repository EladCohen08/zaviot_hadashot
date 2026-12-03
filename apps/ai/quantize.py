import os
from transformers import AutoTokenizer
from optimum.onnxruntime import ORTModelForSequenceClassification, ORTQuantizer
from optimum.onnxruntime.configuration import AutoQuantizationConfig

ORIGINAL = os.path.expanduser("~/projects/zaviot_hadashot/models/zaviot_v4_1_PROD_REROLL")
QUANTIZED = os.path.expanduser("~/projects/zaviot_hadashot/models/zaviot_v4_1_PROD_INT8")
TEMP_DIR = os.path.expanduser("~/projects/zaviot_hadashot/models/temp_onnx")

print("1. Exporting PyTorch to ONNX format...")
model = ORTModelForSequenceClassification.from_pretrained(ORIGINAL, export=True)
tokenizer = AutoTokenizer.from_pretrained(ORIGINAL)
model.save_pretrained(TEMP_DIR)
tokenizer.save_pretrained(TEMP_DIR)

print("2. CRUSHING weights to 8-bit integers (AVX2 Dynamic Quantization)...")
# Notice we are loading straight from TEMP_DIR, skipping the optimizer
quantizer = ORTQuantizer.from_pretrained(TEMP_DIR)

# Target standard CPU architecture (avx2) with dynamic quantization
qconfig = AutoQuantizationConfig.avx2(is_static=False)

quantizer.quantize(save_dir=QUANTIZED, quantization_config=qconfig)
tokenizer.save_pretrained(QUANTIZED)

print(f"Done! The SUPERCHARGED 8-bit model is now saved to: {QUANTIZED}")
