// Cities people can pick when they cannot (or do not want to) share their
// exact location. Coordinates are city centres; [lat, lng].
const PLACES = [
    ['Karachi', 24.8607, 67.0011], ['Lahore', 31.5204, 74.3587], ['Islamabad', 33.6844, 73.0479],
    ['Rawalpindi', 33.5651, 73.0169], ['Faisalabad', 31.4504, 73.1350], ['Multan', 30.1575, 71.5249],
    ['Peshawar', 34.0151, 71.5249], ['Quetta', 30.1798, 66.9750], ['Hyderabad', 25.3960, 68.3578],
    ['Gujranwala', 32.1877, 74.1945], ['Sialkot', 32.4945, 74.5229], ['Sargodha', 32.0836, 72.6711],
    ['Bahawalpur', 29.3956, 71.6836], ['Sukkur', 27.7052, 68.8574], ['Abbottabad', 34.1688, 73.2215],
    ['Mardan', 34.1986, 72.0404], ['Gujrat', 32.5731, 74.0789], ['Sahiwal', 30.6682, 73.1114],
    ['Larkana', 27.5570, 68.2264], ['Muzaffarabad', 34.3700, 73.4711], ['Gilgit', 35.9208, 74.3080],
    ['Dubai', 25.2048, 55.2708], ['Abu Dhabi', 24.4539, 54.3773], ['London', 51.5072, -0.1276],
].map(([name, lat, lng]) => ({ name, lat, lng }));

module.exports = { PLACES };
