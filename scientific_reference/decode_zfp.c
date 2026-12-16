// Read one headerless fixed-precision CARTA tile from stdin, write float32 pixels to stdout.
#include <stdio.h>
#include <stdlib.h>
#include <zfp.h>

int main(int argc, char **argv) {
    if (argc != 4) return 1;
    int width = atoi(argv[1]), height = atoi(argv[2]), precision = atoi(argv[3]);
    if (width < 1 || width > 256 || height < 1 || height > 256 || precision < 1 || precision > 32) return 1;
    size_t count = width * height;
    float *pixels = calloc(count, sizeof(float));
    zfp_field *field = zfp_field_2d(pixels, zfp_type_float, width, height);
    zfp_stream *zfp = zfp_stream_open(NULL);
    zfp_stream_set_precision(zfp, precision);
    size_t capacity = zfp_stream_maximum_size(zfp, field);
    unsigned char *buffer = calloc(capacity, 1);
    size_t size = fread(buffer, 1, capacity, stdin);
    if (!size || ferror(stdin) || fgetc(stdin) != EOF) return 2;
    bitstream *stream = stream_open(buffer, capacity);
    zfp_stream_set_bit_stream(zfp, stream);
    zfp_stream_rewind(zfp);
    size_t consumed = zfp_decompress(zfp, field);
    int ok = consumed == size && fwrite(pixels, sizeof(float), count, stdout) == count;
    zfp_stream_close(zfp);
    stream_close(stream);
    zfp_field_free(field);
    free(buffer);
    free(pixels);
    return ok ? 0 : 3;
}
